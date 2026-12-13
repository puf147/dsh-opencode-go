import test from "node:test";
import assert from "node:assert/strict";
import { apply } from "../index.js";

/**
 * A minimal host context: record the registered route and answer credential
 * lookups from an in-memory map.
 * @param {Record<string, string>} credentials
 */
function fakeContext(credentials) {
	const routes = [];
	return {
		routes,
		effect(fn) {
			return fn();
		},
		get(name) {
			if (name !== "credentials") return undefined;
			return {
				resolve: async (ref) => (credentials[ref] === undefined ? undefined : { value: credentials[ref] })
			};
		},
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
	assert.equal(ctx.routes.length, 1);
	assert.equal(ctx.routes[0].path, "/dsh-opencode-go/usage");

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
