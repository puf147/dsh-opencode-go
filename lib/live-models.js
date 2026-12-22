// @ts-check
/**
 * OpenCode GO live model discovery, in DSH wire terms.
 *
 * `GET {gateway}/v1/models` returns more than ids today: each chat model
 * carries its protocol map (with each protocol's `base_url`), context/output
 * limits, input modalities, reasoning efforts, and compatibility hints. This
 * module turns that payload into the model descriptors the delta adapter can
 * serve, and keeps only models absent from the installed pi-ai catalog.
 *
 * The delta rule is the coexistence rule: a model the built-in `opencode-go`
 * route already serves never appears on the new route, so the original
 * provider remains the only owner of those models and its requests are
 * untouched.
 *
 * @module @puf147/dsh-opencode-go/live-models
 */

import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go";
import { throwLlmError } from "./errors.js";
import { redactSecrets } from "./redact.js";

/** The route the delta adapter owns. */
export const LIVE_ROUTE = "opencode-go-live";

/**
 * Live protocol key -> pi-ai protocol name.
 * `systemone` and `embeddings` are intentionally absent: the first is not a
 * chat protocol the installed pi-ai build serves, the second is not chat.
 */
export const LIVE_PROTOCOL_MAP = Object.freeze({
	"chat-completions": "openai-completions",
	responses: "openai-responses",
	messages: "anthropic-messages",
	"generate-content": "google-generative-ai"
});

/** Preference when a model supports several protocols and names no recommendation. */
const PROTOCOL_PRIORITY = Object.freeze([
	"chat-completions",
	"responses",
	"messages",
	"generate-content"
]);

/** Supported pi-ai thinking levels, in escalation order. */
const THINKING_LEVELS = Object.freeze(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

/** @param {string} baseURL */
export function modelsEndpoint(baseURL) {
	const base = String(baseURL ?? "").replace(/\/+$/, "");
	const versioned = /\/v\d+$/.test(base) ? base : `${base}/v1`;
	return `${versioned}/models`;
}

/**
 * pi-ai's Anthropic SDK appends `/v1/messages` itself, while the OpenAI SDKs
 * expect the version segment to be present. The live `base_url` is already the
 * wire base; normalize only the Anthropic family.
 * @param {string} protocol
 * @param {string} baseUrl
 */
function piBaseUrl(protocol, baseUrl) {
	const base = String(baseUrl ?? "").replace(/\/+$/, "");
	if (protocol === "anthropic-messages") return base.replace(/\/v\d+$/, "");
	return base;
}

/** @param {unknown} value @returns {value is Record<string, any>} */
function record(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** @param {unknown} value */
function positiveInteger(value) {
	return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * The pi-ai protocol a live model should use, preferring the gateway's
 * recommendation.
 * @param {Record<string, any>} raw
 * @returns {{ liveApi: string, protocol: string } | null}
 */
function chooseProtocol(raw) {
	const api = record(raw.api) ? raw.api : {};
	const recommended = typeof raw.recommended_api === "string" ? raw.recommended_api : "";
	const candidates = [recommended, ...PROTOCOL_PRIORITY];
	for (const liveApi of candidates) {
		const protocol = LIVE_PROTOCOL_MAP[liveApi];
		if (protocol !== undefined && record(api[liveApi])) return { liveApi, protocol };
	}
	return null;
}

/**
 * Normalize one live model entry. Returns null for non-chat models, models
 * with no supported wire protocol, or entries without an id.
 * @param {unknown} value
 * @returns {LiveModel | null}
 */
export function normalizeLiveModel(value) {
	if (!record(value)) return null;
	if (value.type !== undefined && value.type !== "chat") return null;
	const id = typeof value.id === "string" && value.id.length > 0 ? value.id : "";
	if (id.length === 0) return null;
	const selected = chooseProtocol(value);
	if (selected === null) return null;

	const apiEntry = /** @type {Record<string, any>} */ (value.api)[selected.liveApi];
	const rawBase = typeof apiEntry.base_url === "string" && apiEntry.base_url.length > 0
		? apiEntry.base_url
		: defaultBaseUrl(selected.protocol);

	const modalities = record(value.modalities) && Array.isArray(value.modalities.input)
		? value.modalities.input
		: [];
	const input = [];
	for (const modality of modalities) {
		if (modality === "text") {
			if (!input.includes("text")) input.push("text");
		} else if (typeof modality === "string" && modality.startsWith("image/")) {
			if (!input.includes("image")) input.push("image");
		}
	}
	if (input.length === 0) input.push("text");

	const reasoning = record(value.capabilities?.reasoning) && value.capabilities.reasoning.supported === true;
	/** @type {string[]} */
	const efforts = [];
	if (reasoning && Array.isArray(value.capabilities.reasoning.effort)) {
		for (const effort of value.capabilities.reasoning.effort) {
			if (THINKING_LEVELS.includes(effort) && effort !== "off" && !efforts.includes(effort)) efforts.push(effort);
		}
	}

	const compatibility = record(apiEntry.compatibility) ? apiEntry.compatibility : {};
	const compat = compatFor(selected.protocol, compatibility);
	const cost = record(value.cost)
		? {
			input: typeof value.cost.input === "number" ? value.cost.input : 0,
			output: typeof value.cost.output === "number" ? value.cost.output : 0,
			cacheRead: typeof value.cost.cache_read === "number" ? value.cost.cache_read : 0,
			cacheWrite: typeof value.cost.cache_write === "number" ? value.cost.cache_write : 0
		}
		: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

	return {
		id,
		name: typeof value.name === "string" && value.name.length > 0 ? value.name : id,
		liveApi: selected.liveApi,
		protocol: selected.protocol,
		baseUrl: piBaseUrl(selected.protocol, rawBase),
		contextWindow: positiveInteger(value.limit?.context) ?? 1_000_000,
		maxTokens: positiveInteger(value.limit?.output) ?? 32_768,
		input,
		reasoning,
		efforts,
		compat,
		cost
	};
}

/** @param {string} protocol */
function defaultBaseUrl(protocol) {
	if (protocol === "anthropic-messages") return "https://opencode.ai/inference/go/anthropic";
	if (protocol === "google-generative-ai") return "https://opencode.ai/inference/go/google/v1beta";
	return "https://opencode.ai/inference/go/openai/v1";
}

/**
 * pi-ai compatibility flags for a delta model.
 *
 * The gateway rejects `developer` roles on both OpenAI families, and the
 * DeepSeek-style closures need their reasoning text replayed. These are the
 * same flags the built-in catalog records for the provider family.
 * @param {string} protocol
 * @param {Record<string, any>} compatibility
 */
function compatFor(protocol, compatibility) {
	if (protocol === "openai-completions") {
		const deepseekThinking = compatibility.reasoning_field === "reasoning_content";
		return {
			supportsDeveloperRole: false,
			supportsStore: false,
			supportsStrictMode: true,
			maxTokensField: "max_tokens",
			...(deepseekThinking
				? {
					requiresReasoningContentOnAssistantMessages: true,
					thinkingFormat: "deepseek"
				}
				: {})
		};
	}
	if (protocol === "openai-responses") return { supportsDeveloperRole: false };
	return undefined;
}

/**
 * Normalize a `/v1/models` payload. Accepts the documented `data` array and
 * the older `models` array shape.
 * @param {unknown} payload
 * @returns {LiveModel[]}
 */
export function normalizeLivePayload(payload) {
	if (!record(payload)) return [];
	const list = Array.isArray(payload.data) ? payload.data : Array.isArray(payload.models) ? payload.models : [];
	/** @type {LiveModel[]} */
	const models = [];
	const seen = new Set();
	for (const entry of list) {
		const model = normalizeLiveModel(entry);
		if (model === null || seen.has(model.id)) continue;
		seen.add(model.id);
		models.push(model);
	}
	return models;
}

let staticIds;

/**
 * The ids the installed pi-ai catalog already serves. This is the same
 * catalog the built-in `opencode-go` route reads, so it is the exact delta
 * boundary.
 * @returns {Set<string>}
 */
export function staticModelIds() {
	if (staticIds === undefined) {
		staticIds = new Set(
			opencodeGoProvider()
				.getModels()
				.filter((model) => model.type === undefined || model.type === "chat")
				.map((model) => model.id)
		);
	}
	return staticIds;
}

/**
 * @param {LiveModel[]} live
 * @returns {{ delta: LiveModel[], liveCount: number, staticCount: number }}
 */
export function partitionLiveModels(live) {
	const known = staticModelIds();
	return {
		delta: live.filter((model) => !known.has(model.id)),
		liveCount: live.length,
		staticCount: known.size
	};
}

/**
 * Read the live catalog. Every failure carries the HTTP status so the host
 * route can distinguish a bad key from a gateway outage.
 * @param {object} input
 * @param {string} input.baseURL
 * @param {string} input.apiKey
 * @param {number} [input.timeoutMs]
 * @param {typeof fetch} [input.fetchImpl]
 * @returns {Promise<LiveModel[]>}
 */
export async function fetchLiveModels({ baseURL, apiKey, timeoutMs = 15000, fetchImpl = fetch }) {
	const url = modelsEndpoint(baseURL);
	let res;
	try {
		res = await fetchImpl(url, {
			headers: { accept: "application/json", authorization: `Bearer ${apiKey}` },
			signal: AbortSignal.timeout(timeoutMs)
		});
	} catch (error) {
		throwLlmError(`live model request failed: ${error instanceof Error ? error.message : String(error)}`, "TRANSPORT");
	}
	if (!res.ok) {
		const body = await res.text().catch(() => "");
		const detail = redactSecrets(body.slice(0, 200), apiKey);
		if (res.status === 401) throwLlmError("the gateway rejected the credential (HTTP 401)", "AUTH", { status: 401 });
		if (res.status === 403) throwLlmError("no active OpenCode GO plan on this account (HTTP 403)", "ENTITLEMENT", { status: 403 });
		throwLlmError(`model gateway error (HTTP ${res.status})${detail.length > 0 ? `: ${detail}` : ""}`, "SERVER", { status: res.status });
	}
	const payload = await res.json().catch(() => null);
	return normalizeLivePayload(payload);
}

/**
 * @typedef {object} LiveModel
 * @property {string} id
 * @property {string} name
 * @property {string} liveApi
 * @property {string} protocol
 * @property {string} baseUrl
 * @property {number} contextWindow
 * @property {number} maxTokens
 * @property {string[]} input
 * @property {boolean} reasoning
 * @property {string[]} efforts
 * @property {Record<string, unknown>|undefined} compat
 * @property {{ input: number, output: number, cacheRead: number, cacheWrite: number }} cost
 */
