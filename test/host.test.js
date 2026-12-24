import test from "node:test";
import assert from "node:assert/strict";
import { apply } from "../index.js";

/**
 * A minimal host context: record the registered route and answer credential
 * lookups from an in-memory map.
 * @param {Record<string, string>} credentials
 * @param {{ llm?: boolean }} [options]
 */
function fakeContext(credentials, options = {}) {
	const routes = [];
	const cleanups = [];
	const registrations = [];
	const injectCallbacks = [];
	return {
		routes,
		registrations,
		inject(_deps, callback) {
			injectCallbacks.push(callback);
			return () => {};
		},
		triggerInject() {
			for (const callback of injectCallbacks.splice(0)) callback();
		},
		effect(fn) {
			const cleanup = fn();
			if (typeof cleanup === "function") cleanups.push(cleanup);
			return cleanup;
		},
		dispose() {
			for (const cleanup of cleanups.splice(0).reverse()) cleanup();
		},
		get(name) {
			if (name !== "credentials") return undefined;
			return {
				resolve: async (ref) => (credentials[ref] === undefined ? undefined : { value: credentials[ref] })
			};
		},
		llm: options.llm === true
			? {
				registerAdapter(providers, adapter) {
					const registration = { providers: [...providers], adapter, replaces: 0, disposed: false };
					registrations.push(registration);
					const handle = () => { registration.disposed = true; };
					handle.replace = (next) => { registration.providers = [...next]; registration.replaces += 1; };
					return handle;
				}
			}
			: undefined,
		webServer: {
			register(route) {
				routes.push(route);
				return () => {};
			}
		}
	};
}

/** @param {string} url @param {RequestInit} [init] */
function fakeResponse(url, init) {
	const body = {
		usage: {
			rolling: { status: "ok", percent: 1 },
			weekly: { status: "ok", percent: 31 },
			monthly: { status: "ok", percent: 41 }
		}
	};
	return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

/**
 * @param {() => Promise<void>} run
 */
async function withFetchStub(run) {
	const original = globalThis.fetch;
	let calls = 0;
	globalThis.fetch = async (url) => {
		calls += 1;
		return fakeResponse(url);
	};
	try {
		await run();
	} finally {
		globalThis.fetch = original;
	}
	return () => calls;
}

/** @param {string} method */
function fakeRequest(method = "GET") {
	return { method };
}

function fakeResponseSink() {
	return {
		statusCode: 200,
		headers: {},
		body: "",
		setHeader(name, value) {
			this.headers[name] = value;
		},
		end(body) {
			this.body = body;
		}
	};
}

test("registers the usage route and serves normalized remaining percentages", async () => {
	const ctx = fakeContext({ OPENCODE_GO_API_KEY: "secret" });
	apply(ctx, {});
	assert.equal(ctx.routes.length, 2);
	assert.equal(ctx.routes[0].path, "/dsh-opencode-go/usage");
	assert.equal(ctx.routes[1].path, "/dsh-opencode-go/live-models");

	const calls = await withFetchStub(async () => {
		const res = fakeResponseSink();
		await ctx.routes[0].handler(fakeRequest("GET"), res);
		const json = JSON.parse(res.body);
		assert.equal(res.statusCode, 200);
		assert.equal(json.ok, true);
		assert.deepEqual(json.windows.map((window) => window.remainingPercent), [99, 69, 59]);
		assert.equal(typeof json.refreshMs, "number");
		assert.equal(res.body.includes("secret"), false);
	});
	assert.equal(calls(), 1);
});

test("GET reuses the host cache while POST forces a fresh read", async () => {
	const ctx = fakeContext({ OPENCODE_GO_API_KEY: "secret" });
	apply(ctx, { refreshSeconds: 60 });
	const calls = await withFetchStub(async () => {
		await ctx.routes[0].handler(fakeRequest("GET"), fakeResponseSink());
		const cached = fakeResponseSink();
		await ctx.routes[0].handler(fakeRequest("GET"), cached);
		assert.equal(JSON.parse(cached.body).cached, true);
		await ctx.routes[0].handler(fakeRequest("POST"), fakeResponseSink());
	});
	assert.equal(calls(), 2);
});

test("a missing credential is reported without calling the gateway", async () => {
	const ctx = fakeContext({});
	apply(ctx, {});
	const calls = await withFetchStub(async () => {
		const res = fakeResponseSink();
		await ctx.routes[0].handler(fakeRequest("GET"), res);
		const json = JSON.parse(res.body);
		assert.equal(res.statusCode, 400);
		assert.equal(json.code, "missing-credential");
		assert.equal(json.ref, "OPENCODE_GO_API_KEY");
	});
	assert.equal(calls(), 0);
});

test("a gateway 401 keeps its status and auth kind", async () => {
	const ctx = fakeContext({ OPENCODE_GO_API_KEY: "secret" });
	apply(ctx, {});
	const original = globalThis.fetch;
	globalThis.fetch = async () => new Response("denied", { status: 401 });
	try {
		const res = fakeResponseSink();
		await ctx.routes[0].handler(fakeRequest("GET"), res);
		assert.equal(res.statusCode, 401);
		assert.equal(JSON.parse(res.body).code, "auth");
	} finally {
		globalThis.fetch = original;
	}
});

test("host error responses redact the credential", async () => {
	const apiKey = "test-credential-1234567890";
	const ctx = fakeContext({ OPENCODE_GO_API_KEY: apiKey });
	apply(ctx, {});
	const original = globalThis.fetch;
	globalThis.fetch = async () => new Response(JSON.stringify({
		error: { message: `bad key ${apiKey}` }
	}), { status: 500 });
	try {
		const res = fakeResponseSink();
		await ctx.routes[0].handler(fakeRequest("GET"), res);
		assert.equal(res.statusCode, 502);
		assert.equal(res.body.includes(apiKey), false);
		assert.equal(res.body.includes("[redacted]"), true);
	} finally {
		globalThis.fetch = original;
	}
});

test("registers the live route only for models outside the installed catalog", async () => {
	const ctx = fakeContext({ OPENCODE_GO_API_KEY: "secret" }, { llm: true });
	const original = globalThis.fetch;
	globalThis.fetch = async (url) => {
		if (String(url).endsWith("/v1/models")) {
			return new Response(JSON.stringify({
				data: [{
					id: "delta-only-test-model",
					name: "Delta Only",
					type: "chat",
					recommended_api: "chat-completions",
					api: {
						"chat-completions": {
							base_url: "https://opencode.ai/inference/go/openai/v1"
						}
					},
					modalities: { input: ["text"] },
					limit: { context: 200000, output: 64000 }
				}]
			}), { status: 200 });
		}
		return fakeResponse(url);
	};
	try {
		apply(ctx, {});
		for (let attempt = 0; attempt < 100 && ctx.registrations.length === 0; attempt += 1) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		assert.equal(ctx.registrations.length, 1);
		assert.deepEqual(ctx.registrations[0].providers, ["opencode-go-live"]);
		const models = await ctx.registrations[0].adapter.listModels("opencode-go-live");
		assert.deepEqual(models.map((model) => model.id), ["delta-only-test-model"]);
	} finally {
		ctx.dispose();
		globalThis.fetch = original;
	}
});

test("waits for the credentials service and registers when it becomes available", async () => {
	const credentials = {};
	const ctx = fakeContext(credentials, { llm: true });
	const original = globalThis.fetch;
	globalThis.fetch = async (url) => {
		if (String(url).endsWith("/v1/models")) {
			return new Response(JSON.stringify({
				data: [{
					id: "delayed-credential-model",
					name: "Delayed",
					type: "chat",
					recommended_api: "chat-completions",
					api: { "chat-completions": { base_url: "https://opencode.ai/inference/go/openai/v1" } },
					modalities: { input: ["text"] },
					limit: { context: 200000, output: 64000 }
				}]
			}), { status: 200 });
		}
		return fakeResponse(url);
	};
	try {
		apply(ctx, {});
		await new Promise((resolve) => setTimeout(resolve, 30));
		assert.equal(ctx.registrations.length, 0);
		credentials.OPENCODE_GO_API_KEY = "secret";
		ctx.triggerInject();
		for (let attempt = 0; attempt < 100 && ctx.registrations.length === 0; attempt += 1) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		assert.equal(ctx.registrations.length, 1);
		assert.deepEqual(ctx.registrations[0].providers, ["opencode-go-live"]);
	} finally {
		ctx.dispose();
		globalThis.fetch = original;
	}
});
