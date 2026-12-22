// @ts-check
/**
 * The delta provider.
 *
 * It owns one route (`opencode-go-live`) and serves only models the installed
 * pi-ai catalog does not have. Requests are encoded by the same pi-ai protocol
 * implementations and the same OpenCode session-header wrapper the built-in
 * `opencode-go` route uses; this adapter only supplies the live descriptors
 * and the DSH <-> pi-ai vocabulary conversion.
 *
 * @module @puf147/dsh-opencode-go/live-adapter
 */

import { createProvider } from "@earendil-works/pi-ai/models";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { googleGenerativeAIApi } from "@earendil-works/pi-ai/api/google-generative-ai.lazy";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { withOpenCodeSessionHeader } from "@earendil-works/pi-ai/providers/opencode-headers";
import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go";
import { attributionHeaders, assertUsableApiKey, llmError } from "./errors.js";
import { LIVE_ROUTE } from "./live-models.js";
import { toPiContext, toPiModel, streamVia } from "./pi-wire.js";

/** The exact API implementations the built-in OpenCode provider wraps. */
const API_MAP = Object.freeze({
	"anthropic-messages": withOpenCodeSessionHeader(anthropicMessagesApi()),
	"google-generative-ai": withOpenCodeSessionHeader(googleGenerativeAIApi()),
	"openai-completions": withOpenCodeSessionHeader(openAICompletionsApi()),
	"openai-responses": withOpenCodeSessionHeader(openAIResponsesApi())
});

/** The built-in provider's own auth descriptor, so credential discovery matches. */
const OPENCODE_AUTH = opencodeGoProvider().auth;

const DISPLAY_NAME = "OpenCode GO (live)";
const DEFAULT_OUTPUT_CAP = 32768;

/** @param {any} value */
function outputCap(model, requested) {
	const desired = typeof requested === "number" && requested > 0 ? requested : DEFAULT_OUTPUT_CAP;
	const ceiling = model.maxTokens ?? DEFAULT_OUTPUT_CAP;
	return Math.max(1024, Math.min(desired, ceiling, model.contextWindow ?? desired));
}

/**
 * Request-image target: bound the long edge and the encoded bytes for the
 * gateway. Mirrors the retirement policy the plus adapter used.
 * @param {any} ref
 * @param {number|undefined} width
 * @param {number|undefined} height
 */
function imageTarget(ref, width, height) {
	const ctxWidth = typeof width === "number" && width > 0 ? width : 1;
	const ctxHeight = typeof height === "number" && height > 0 ? height : 1;
	const longEdge = Math.max(ctxWidth, ctxHeight);
	const scale = longEdge > 2048 ? 2048 / longEdge : 1;
	return {
		width: Math.max(1, Math.round(ctxWidth * scale)),
		height: Math.max(1, Math.round(ctxHeight * scale)),
		maxImageBytes: 2 * 1024 * 1024,
		imageTargetBytes: 2 * 1024 * 1024
	};
}

/**
 * Read request images through the mounted attachment store, if any.
 * @param {any} options
 * @param {any} attachments
 * @param {boolean} acceptsImages
 * @returns {Promise<Map<string, { data: Uint8Array, mediaType: string, width: number, height: number }>>}
 */
async function prepareImages(options, attachments, acceptsImages) {
	const images = new Map();
	if (!acceptsImages || attachments === undefined || attachments === null) return images;
	if (typeof attachments.readImageRequest !== "function") return images;
	/** @type {any[]} */
	const refs = [];
	const collect = (content) => {
		for (const block of content ?? []) {
			if (block.type === "image" && block.offloaded !== true) {
				if (!refs.some((ref) => ref.attachmentId === block.attachment.attachmentId)) refs.push(block.attachment);
			} else if (block.type === "tool-result") {
				collect(block.content);
			}
		}
	};
	for (const message of options.messages ?? []) {
		if (message.role === "user" || message.role === "tool") collect(message.content);
	}
	if (refs.length === 0) return images;
	const versions = await Promise.all(refs.map((ref) => attachments.readImageRequest(
		ref,
		imageTarget(ref, ref.width, ref.height),
		options.signal
	)));
	refs.forEach((ref, index) => {
		const version = versions[index];
		if (version === undefined) return;
		images.set(ref.attachmentId, {
			data: version.data,
			mediaType: version.mediaType,
			width: version.width,
			height: version.height
		});
	});
	const bytes = (version) => Math.ceil(version.data.byteLength * 4 / 3);
	const total = [...images.values()].reduce((sum, version) => sum + bytes(version), 0);
	const maxBytes = 20 * 1024 * 1024;
	if (total > maxBytes) {
		let remaining = total;
		let offload = 0;
		for (const version of images.values()) {
			if (remaining <= maxBytes) break;
			remaining -= bytes(version);
			offload += 1;
		}
		throw llmError(
			`request images total ${total} bytes exceeds the ${maxBytes} request budget`,
			"IMAGE_OFFLOAD_REQUIRED",
			{ offloadImages: Math.max(1, offload) }
		);
	}
	return images;
}

/**
 * Create the route adapter. `setModels` swaps the delta catalog; the host
 * calls it after a successful live refresh.
 * @param {object} deps
 * @param {() => import("./live-models.js").LiveModel[]} deps.getModels
 * @param {() => Promise<string|undefined>} deps.resolveApiKey
 * @param {() => any} [deps.resolveAttachments]
 */
export function createLiveAdapter({ getModels, resolveApiKey, resolveAttachments }) {
	/**
	 * @param {string} id
	 * @returns {import("./live-models.js").LiveModel|undefined}
	 */
	const modelById = (id) => getModels().find((model) => model.id === id);

	return {
		/** @param {string} provider */
		providerInfo(provider) {
			return { id: provider, name: DISPLAY_NAME };
		},

		providerRetryPolicy() {
			return {
				mode: "normal",
				maxRetries: 2,
				retryableCodes: ["EMPTY_RESPONSE", "RATE_LIMIT", "SERVER", "TIMEOUT", "TRANSPORT", "PROVIDER_ERROR"],
				initialDelayMs: 800,
				maxDelayMs: 15000,
				jitterRatio: 0.1
			};
		},

		/**
		 * The base adapter declares no provider-side image pricing; the
		 * token meter then uses its own neutral estimate.
		 */
		imageRequestPricing() {
			return undefined;
		},

		/** @param {string} _provider @param {string} _model @param {any} image */
		imageRequestTarget(_provider, _model, image) {
			return imageTarget(image, image.width, image.height);
		},

		/** @param {string} provider */
		async listModels(provider) {
			return getModels().map((model) => ({
				provider,
				id: model.id,
				name: model.name,
				...(model.input.length > 0 ? { inputModalities: model.input } : {})
			}));
		},

		/** @param {string} provider @param {string} model */
		async resolveModel(provider, model) {
			const entry = modelById(model);
			if (entry === undefined) {
				throw llmError(`live model "${model}" is no longer advertised by the gateway`, "UNKNOWN_MODEL");
			}
			const reasoning = entry.reasoning && entry.efforts.length > 0
				? {
					efforts: ["off", ...entry.efforts].map((id) => ({ id, name: id })),
					...(entry.efforts.includes("high")
						? { defaultEffort: "high" }
						: { defaultEffort: entry.efforts[entry.efforts.length - 1] })
				}
				: undefined;
			return {
				provider,
				id: entry.id,
				name: entry.name,
				context: { contextWindow: entry.contextWindow },
				defaultMaxTokens: outputCap(entry, undefined),
				...(reasoning === undefined ? {} : { reasoning }),
				...(entry.input.length > 0 ? { inputModalities: entry.input } : {})
			};
		},

		/** @param {string} provider @param {string} model */
		async prepareCall(provider, model, signal) {
			return {
				model: await this.resolveModel(provider, model, signal),
				stream: (options) => this.stream({ ...options, provider, model })
			};
		},

		/** @param {import("./types.js").GenerateOptionsLike} options */
		async *stream(options) {
			if (options.provider !== LIVE_ROUTE) {
				throw llmError(`route "${options.provider}" is not served by the live adapter`, "INVALID_REQUEST");
			}
			const entry = modelById(options.model);
			if (entry === undefined) {
				throw llmError(`live model "${options.model}" is no longer advertised by the gateway`, "UNKNOWN_MODEL");
			}
			const key = assertUsableApiKey(await resolveApiKey());
			const images = await prepareImages(options, resolveAttachments?.(), entry.input.includes("image"));
			const piModel = toPiModel(entry);
			const context = toPiContext({
				options,
				images,
				api: entry.protocol,
				provider: "opencode-go"
			});
			// A per-call provider keeps its model catalog exactly the current
			// delta; the API map is the shared, immutable implementation table.
			const provider = createProvider({
				id: LIVE_ROUTE,
				name: DISPLAY_NAME,
				auth: OPENCODE_AUTH,
				models: [piModel],
				api: API_MAP
			});
			const effort = options.reasoningEffort;
			const maxTokens = outputCap(entry, options.maxTokens);
			yield* streamVia({
				provider,
				model: piModel,
				context,
				options: {
					apiKey: key,
					headers: attributionHeaders(),
					// The API wrapper turns this into `x-opencode-session`; the
					// built-in route uses the same wrapper and the same session id.
					sessionId: options.sessionId !== undefined && options.sessionId !== null
						? String(options.sessionId)
						: "dsh-opencode-go-live",
					maxRetries: 0,
					timeoutMs: 300000,
					...(effort !== undefined && effort !== "off" ? { reasoning: effort } : {}),
					maxTokens,
					...(typeof options.temperature === "number" ? { temperature: options.temperature } : {}),
					...(options.signal !== undefined ? { signal: options.signal } : {})
				}
			});
		}
	};
}
