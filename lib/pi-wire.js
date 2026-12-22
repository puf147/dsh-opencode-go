// @ts-check
/**
 * DSH <-> pi-ai vocabulary bridge.
 *
 * The actual HTTP request is encoded by pi-ai's per-protocol API modules,
 * exactly as the built-in `llm-pi-ai` adapter does. This module only builds
 * the pi-ai model descriptor and `Context`, and maps the event stream back to
 * DSH chunks. The OpenCode session header is added by pi-ai's own
 * `withOpenCodeSessionHeader` wrapper, not hand-written here.
 *
 * The conversion is adapted from the MIT-licensed `dsh-opencode-go-plus`
 * package (same author) and from DSH's `llm-pi-ai` adapter shape; see
 * `NOTICE` for attribution.
 *
 * @module @puf147/dsh-opencode-go/pi-wire
 */

import { isContextOverflow } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import {
	CONTEXT_WINDOW_EXCEEDED_CODE,
	EMPTY_RESPONSE_CODE,
	QUOTA_EXCEEDED_CODE,
	isQuotaExceededError,
	llmError
} from "./errors.js";

const NO_COST = Object.freeze({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });

/**
 * Build the pi-ai model descriptor for one live model. `provider` stays
 * `opencode-go` so replay/identity checks and the gateway's OpenCode header
 * wrapper see the same provider family as the built-in route.
 * @param {import("./live-models.js").LiveModel} model
 * @returns {any}
 */
export function toPiModel(model) {
	/** @type {Record<string, string|null>} */
	const thinkingLevelMap = {};
	if (model.reasoning && model.efforts.length > 0) {
		thinkingLevelMap.off = null;
		for (const level of model.efforts) thinkingLevelMap[level] = level;
	}
	return {
		id: model.id,
		name: model.name,
		api: model.protocol,
		provider: "opencode-go",
		baseUrl: model.baseUrl,
		reasoning: model.reasoning,
		input: model.input,
		cost: model.cost ?? NO_COST,
		contextWindow: model.contextWindow,
		maxTokens: model.maxTokens,
		...(model.compat === undefined ? {} : { compat: model.compat }),
		...(Object.keys(thinkingLevelMap).length > 0 ? { thinkingLevelMap } : {}),
		type: "chat"
	};
}

/**
 * Convert one DSH block list into pi-ai content parts.
 * @param {readonly any[]} blocks
 * @param {Map<string, { data: Uint8Array, mediaType: string }>} images
 * @returns {any[]}
 */
function contentOf(blocks, images) {
	/** @type {any[]} */
	const parts = [];
	for (const block of blocks) {
		if (block.type === "text") {
			if (block.text.length > 0) parts.push({ type: "text", text: block.text });
		} else if (block.type === "image") {
			if (block.offloaded === true) continue;
			const version = images.get(block.attachment.attachmentId);
			if (version === undefined) continue;
			parts.push({
				type: "image",
				data: Buffer.from(version.data).toString("base64"),
				mimeType: version.mediaType
			});
		}
	}
	return parts;
}

/**
 * Convert the DSH conversation into pi-ai's `Context`.
 * @param {object} input
 * @param {import("./types.js").GenerateOptionsLike} input.options
 * @param {Map<string, { data: Uint8Array, mediaType: string }>} input.images
 * @param {string} input.api
 * @param {string} [input.provider]
 * @returns {any}
 */
export function toPiContext({ options, images, api, provider = "opencode-go" }) {
	/** @type {any[]} */
	const messages = [];
	/** @type {Map<string, string>} */
	const toolNames = new Map();
	/** @type {string[]} */
	const systemParts = [];
	if (typeof options.system === "string" && options.system.length > 0) systemParts.push(options.system);

	for (const message of options.messages) {
		if (message.role === "system" || message.role === "developer") {
			const text = message.content
				.filter((block) => block.type === "text")
				.map((block) => block.text)
				.join("");
			if (text.length > 0) systemParts.push(text);
			continue;
		}

		if (message.role === "tool") {
			const content = contentOf(message.content, images);
			messages.push({
				role: "toolResult",
				toolCallId: message.toolCallId,
				toolName: toolNames.get(String(message.toolCallId)) ?? "unknown",
				content: content.length > 0 ? content : [{ type: "text", text: "(no output)" }],
				isError: message.isError === true,
				timestamp: Date.now()
			});
			continue;
		}

		if (message.role === "user") {
			// Legacy shape: some hosts represent a tool result as a tool-sourced
			// user message.
			if (message.source?.kind === "tool") {
				const result = message.content[0];
				messages.push({
					role: "toolResult",
					toolCallId: result.toolCallId,
					toolName: toolNames.get(String(result.toolCallId)) ?? "unknown",
					content: contentOf(result.content ?? [], images),
					isError: result.isError === true,
					timestamp: Date.now()
				});
				continue;
			}
			const parts = contentOf(message.content, images);
			if (parts.length === 0) continue;
			messages.push({
				role: "user",
				content: parts.every((part) => part.type === "text")
					? parts.map((part) => part.text).join("")
					: parts,
				timestamp: Date.now()
			});
			continue;
		}

		if (message.role !== "assistant") continue;
		/** @type {any[]} */
		const parts = [];
		for (const block of message.content) {
			if (block.type === "text") {
				if (block.text.length > 0) parts.push({ type: "text", text: block.text });
			} else if (block.type === "tool-call") {
				toolNames.set(String(block.id), block.name);
				let args = {};
				try {
					args = JSON.parse(block.arguments);
				} catch {
					args = {};
				}
				parts.push({ type: "toolCall", id: block.id, name: block.name, arguments: args });
			} else if (block.type === "reasoning" && api === "openai-completions") {
				if (block.text.length > 0) {
					parts.push({
						type: "thinking",
						thinking: block.text,
						thinkingSignature: "reasoning_content"
					});
				}
			}
		}
		if (parts.length === 0) continue;
		messages.push({
			role: "assistant",
			content: parts,
			api,
			provider,
			model: options.model,
			usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: NO_COST },
			stopReason: "stop",
			timestamp: Date.now()
		});
	}

	return {
		...(systemParts.length > 0 ? { systemPrompt: systemParts.join("\n\n") } : {}),
		messages,
		...(Array.isArray(options.tools) && options.tools.length > 0
			? {
				tools: options.tools.map((tool) => ({
					name: tool.name,
					description: tool.description,
					parameters: tool.parameters
				}))
			}
			: {})
	};
}

/** @param {any} usage */
function mapUsage(usage) {
	return {
		inputTokens: usage?.input ?? 0,
		outputTokens: usage?.output ?? 0,
		...(typeof usage?.totalTokens === "number" ? { totalTokens: usage.totalTokens } : {}),
		...(usage?.cacheRead > 0 ? { cacheReadTokens: usage.cacheRead } : {}),
		...(usage?.cacheWrite > 0 ? { cacheWriteTokens: usage.cacheWrite } : {})
	};
}

/** @param {string} message */
function classifyPiAiError(message) {
	if (isQuotaExceededError(message)) return QUOTA_EXCEEDED_CODE;
	if (/\b401\b|\b403\b|invalid.?api.?key|authentication_error|autherror|unauthor/i.test(message)) return "AUTH";
	if (/\b429\b|rate.?limit/i.test(message)) return "RATE_LIMIT";
	if (/\b413\b|payload too large|request body too large/i.test(message)) return "INVALID_REQUEST";
	if (/\b400\b|invalid.?request/i.test(message)) return "INVALID_REQUEST";
	if (/\b5\d\d\b/.test(message)) return "SERVER";
	if (/\btime(?:d)?\s*out\b|timeout/i.test(message)) return "TIMEOUT";
	if (/stream ended (?:before|without)\b/i.test(message)) return "TRANSPORT";
	if (/\b(?:network|connection|socket|fetch)\b|\bECONN[A-Z]+\b/i.test(message)
		|| /\bterminated\b|premature close/i.test(message)) return "TRANSPORT";
	return "PROVIDER_ERROR";
}

/** @param {any} message @param {number} contextWindow */
function mapStopReason(message, contextWindow) {
	const errorMessage = String(message?.errorMessage ?? "");
	const overflow = isContextOverflow(message, contextWindow)
		|| (message?.stopReason === "error" && /context window|too many tokens|maximum context/i.test(errorMessage));
	if (overflow) {
		return {
			kind: "error",
			failure: {
				message: errorMessage || `context window exceeded for model "${message?.model}"`,
				code: CONTEXT_WINDOW_EXCEEDED_CODE
			}
		};
	}
	switch (message?.stopReason) {
		case "stop":
			return Array.isArray(message.content) && message.content.length === 0
				? {
					kind: "error",
					failure: {
						message: `model "${message.model}" returned a completed response with no content`,
						code: EMPTY_RESPONSE_CODE
					}
				}
				: { kind: "stop" };
		case "length":
			return { kind: "max-tokens" };
		case "toolUse":
			return { kind: "tool-calls" };
		case "aborted":
			return { kind: "aborted", failure: { message: message.errorMessage ?? "stream aborted", code: "ABORTED" } };
		case "error":
			return {
				kind: "error",
				failure: { message: errorMessage || "provider stream failed", code: classifyPiAiError(errorMessage) }
			};
		default:
			return {
				kind: "error",
				failure: {
					message: errorMessage || `stopped: ${String(message?.stopReason)}`,
					code: classifyPiAiError(errorMessage)
				}
			};
	}
}

/**
 * Drive one call through the same pi-ai provider/API wrappers the built-in
 * route uses, and translate events into DSH chunks.
 * @param {object} input
 * @param {any} input.provider
 * @param {any} input.model
 * @param {any} input.context
 * @param {any} input.options
 * @returns {AsyncIterable<import("./types.js").StreamChunkLike>}
 */
export async function* streamVia({ provider, model, context, options }) {
	/** @type {Map<number, { id: string, name: string }>} */
	const toolIds = new Map();
	// `Provider.streamSimple` takes a normalized transcript; the compat-level
	// `streamSimple` helper is the one that folds `systemPrompt`/`tools`. Fold
	// here exactly as the built-in Models collection does, or the request loses
	// the system prompt and every tool declaration.
	for await (const event of provider.streamSimple(model, normalizeContext(context), options)) {
		switch (event.type) {
			case "text_start":
				yield { type: "block-start", index: event.contentIndex, blockType: "text" };
				break;
			case "text_delta":
				yield { type: "text-delta", index: event.contentIndex, text: event.delta };
				break;
			case "text_end":
				yield { type: "block-end", index: event.contentIndex, block: { type: "text", text: event.content } };
				break;
			case "thinking_start":
				yield { type: "block-start", index: event.contentIndex, blockType: "reasoning" };
				break;
			case "thinking_delta":
				yield { type: "reasoning-delta", index: event.contentIndex, text: event.delta };
				break;
			case "thinking_end":
				yield {
					type: "block-end",
					index: event.contentIndex,
					block: { type: "reasoning", text: event.content }
				};
				break;
			case "toolcall_start": {
				const partial = event.partial?.content?.[event.contentIndex];
				toolIds.set(event.contentIndex, {
					id: partial?.type === "toolCall" ? String(partial.id) : "",
					name: partial?.type === "toolCall" ? String(partial.name) : ""
				});
				yield { type: "block-start", index: event.contentIndex, blockType: "tool-call" };
				break;
			}
			case "toolcall_delta": {
				const known = toolIds.get(event.contentIndex);
				yield {
					type: "tool-call-delta",
					index: event.contentIndex,
					id: known?.id ?? "",
					...(known?.name !== undefined && known.name.length > 0 ? { name: known.name } : {}),
					argumentsDelta: event.delta
				};
				break;
			}
			case "toolcall_end":
				yield {
					type: "block-end",
					index: event.contentIndex,
					block: {
						type: "tool-call",
						id: String(event.toolCall.id),
						name: String(event.toolCall.name),
						arguments: JSON.stringify(event.toolCall.arguments ?? {})
					}
				};
				break;
			case "done":
				yield { type: "usage", usage: mapUsage(event.message?.usage) };
				yield { type: "finish", reason: mapStopReason(event.message, model.contextWindow) };
				return;
			case "error": {
				const failure = event.error ?? {};
				yield { type: "usage", usage: mapUsage(failure.usage) };
				yield {
					type: "finish",
					reason: mapStopReason(
						options?.signal?.aborted === true ? { ...failure, stopReason: "aborted" } : failure,
						model.contextWindow
					)
				};
				return;
			}
			default:
				break;
		}
	}
	throw llmError("pi-ai event stream ended without done/error", "STREAM_CLOSED");
}
