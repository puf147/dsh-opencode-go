import test from "node:test";
import assert from "node:assert/strict";
import {
	LIVE_ROUTE,
	fetchLiveModels,
	modelsEndpoint,
	normalizeLiveModel,
	normalizeLivePayload,
	partitionLiveModels,
	staticModelIds
} from "../lib/live-models.js";
import { createLiveAdapter } from "../lib/live-adapter.js";

function liveModel(overrides = {}) {
	return {
		id: "new-model",
		name: "New Model",
		type: "chat",
		recommended_api: "chat-completions",
		api: {
			"chat-completions": {
				base_url: "https://opencode.ai/inference/go/openai/v1",
				compatibility: { reasoning_field: "reasoning_content" }
			},
			messages: {
				base_url: "https://opencode.ai/inference/go/anthropic/v1"
			}
		},
		modalities: { input: ["text", "image/png", "audio/mpeg"] },
		limit: { context: 200000, output: 64000 },
		capabilities: { reasoning: { supported: true, effort: ["low", "high", "xhigh"] } },
		cost: { input: 1, output: 2, cache_read: 0.1, cache_write: 0 },
		...overrides
	};
}

test("models endpoint accepts a base with and without /v1", () => {
	assert.equal(modelsEndpoint("https://opencode.ai/zen/go"), "https://opencode.ai/zen/go/v1/models");
	assert.equal(modelsEndpoint("https://opencode.ai/zen/go/v1/"), "https://opencode.ai/zen/go/v1/models");
});

test("normalizes the recommended protocol, limits, modalities and reasoning", () => {
	const model = normalizeLiveModel(liveModel());
	assert.equal(model.id, "new-model");
	assert.equal(model.protocol, "openai-completions");
	assert.equal(model.baseUrl, "https://opencode.ai/inference/go/openai/v1");
	assert.equal(model.contextWindow, 200000);
	assert.equal(model.maxTokens, 64000);
	assert.deepEqual(model.input, ["text", "image"]);
	assert.equal(model.reasoning, true);
	assert.deepEqual(model.efforts, ["low", "high", "xhigh"]);
	assert.equal(model.compat.requiresReasoningContentOnAssistantMessages, true);
	assert.equal(model.compat.thinkingFormat, "deepseek");
});

test("normalizes Anthropic's base URL the way the SDK expects", () => {
	const model = normalizeLiveModel(liveModel({ recommended_api: "messages" }));
	assert.equal(model.protocol, "anthropic-messages");
	assert.equal(model.baseUrl, "https://opencode.ai/inference/go/anthropic");
});

test("falls back to a supported protocol when the recommendation is unsupported", () => {
	const model = normalizeLiveModel(liveModel({
		recommended_api: "systemone",
		api: {
			systemone: { base_url: "https://opencode.ai/inference/go/systemone/v1" },
			responses: { base_url: "https://opencode.ai/inference/go/openai/v1" }
		}
	}));
	assert.equal(model.protocol, "openai-responses");
});

test("drops non-chat and unsupported entries", () => {
	assert.equal(normalizeLiveModel(liveModel({ type: "embedding" })), null);
	assert.equal(normalizeLiveModel(liveModel({ api: { systemone: { base_url: "x" } } })), null);
	assert.equal(normalizeLiveModel(null), null);
});

test("delta excludes models the installed catalog already serves", () => {
	const known = [...staticModelIds()][0];
	const live = normalizeLivePayload({
		data: [liveModel({ id: known, name: "Known" }), liveModel({ id: "brand-new", name: "Brand New" })]
	});
	const result = partitionLiveModels(live);
	assert.deepEqual(result.delta.map((model) => model.id), ["brand-new"]);
	assert.equal(result.liveCount, 2);
	assert.equal(result.staticCount, staticModelIds().size);
});

test("fetchLiveModels sends the bearer credential and reads data", async () => {
	let seen;
	const fetchImpl = async (url, init) => {
		seen = { url, init };
		return new Response(JSON.stringify({ data: [liveModel()] }), { status: 200 });
	};
	const models = await fetchLiveModels({ baseURL: "https://opencode.ai/zen/go", apiKey: "key", fetchImpl });
	assert.equal(models.length, 1);
	assert.equal(seen.url, "https://opencode.ai/zen/go/v1/models");
	assert.equal(new Headers(seen.init.headers).get("authorization"), "Bearer key");
});

test("the live adapter advertises and resolves only the delta catalog", async () => {
	const models = normalizeLivePayload({ data: [liveModel({ id: "brand-new" })] });
	const adapter = createLiveAdapter({
		getModels: () => models,
		resolveApiKey: async () => "key",
		resolveAttachments: () => undefined
	});
	assert.deepEqual(await adapter.listModels(LIVE_ROUTE), [{
		provider: LIVE_ROUTE,
		id: "brand-new",
		name: "New Model",
		inputModalities: ["text", "image"]
	}]);
	const resolved = await adapter.resolveModel(LIVE_ROUTE, "brand-new");
	assert.equal(resolved.context.contextWindow, 200000);
	assert.equal(resolved.defaultMaxTokens, 32768);
	assert.deepEqual(resolved.inputModalities, ["text", "image"]);
	assert.equal(resolved.reasoning.defaultEffort, "high");
});

test("the live adapter implements the LLM service's image hooks", () => {
	const adapter = createLiveAdapter({
		getModels: () => [],
		resolveApiKey: async () => "key"
	});
	assert.equal(typeof adapter.imageRequestPricing, "function");
	assert.equal(typeof adapter.imageRequestTarget, "function");
	assert.equal(adapter.imageRequestPricing(LIVE_ROUTE, "brand-new"), undefined);
	const target = adapter.imageRequestTarget(LIVE_ROUTE, "brand-new", { width: 4000, height: 2000, bytes: 9_000_000 });
	assert.deepEqual(target, {
		width: 2048,
		height: 1024,
		maxImageBytes: 2 * 1024 * 1024,
		imageTargetBytes: 2 * 1024 * 1024
	});
});

test("the live adapter sends the system prompt and tool declarations", async () => {
	const models = normalizeLivePayload({ data: [liveModel({ id: "brand-new" })] });
	const adapter = createLiveAdapter({
		getModels: () => models,
		resolveApiKey: async () => "key",
		resolveAttachments: () => undefined
	});
	const original = globalThis.fetch;
	let captured;
	globalThis.fetch = async (url, init) => {
		captured = {
			url: String(url),
			headers: new Headers(init?.headers),
			body: init?.body ? JSON.parse(String(init.body)) : null
		};
		throw new Error("captured");
	};
	try {
		for await (const chunk of adapter.stream({
			provider: LIVE_ROUTE,
			model: "brand-new",
			system: "system prompt",
			messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
			tools: [{
				name: "echo",
				description: "Echo text",
				parameters: { type: "object", properties: { text: { type: "string" } } }
			}],
			sessionId: "session-1",
			reasoningEffort: "high"
		})) {
			// The captured fetch throws; the adapter converts that to a finish chunk.
		}
	} finally {
		globalThis.fetch = original;
	}
	assert.ok(captured !== undefined);
	assert.equal(captured.url, "https://opencode.ai/inference/go/openai/v1/chat/completions");
	assert.equal(captured.headers.get("x-opencode-session"), "session-1");
	assert.equal(captured.headers.get("x-stainless-timeout"), null);
	assert.equal(captured.body.model, "brand-new");
	assert.deepEqual(captured.body.messages[0], { role: "system", content: "system prompt" });
	assert.equal(captured.body.tools[0].function.name, "echo");
	assert.equal(captured.body.tools[0].function.parameters.properties.text.type, "string");
	assert.deepEqual(captured.body.thinking, { type: "enabled" });
});
