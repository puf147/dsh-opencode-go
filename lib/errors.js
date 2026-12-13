// @ts-check
/**
 * Small adapter-facing helpers.
 *
 * This plugin deliberately does not import `@deepseek-ai/dsh-llm` (a
 * directory-installed plugin resolves from its own checkout, not the profile),
 * so an adapter failure is a plain Error that carries the same `failure`
 * snapshot the LLM service normalizes. Error class identity is not required.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

export {
	CONTEXT_WINDOW_EXCEEDED_CODE,
	EMPTY_RESPONSE_CODE,
	QUOTA_EXCEEDED_CODE
} from "./constants.js";

/**
 * @param {string} message
 * @param {string} code
 * @param {Record<string, unknown>} [extra]
 * @returns {Error & { code: string, failure: Record<string, unknown> }}
 */
export function llmError(message, code, extra = {}) {
	const error = /** @type {Error & { code: string, failure: Record<string, unknown> }} */ (new Error(message));
	error.name = "LlmError";
	error.code = code;
	error.failure = { message, code, ...extra };
	Object.assign(error, extra);
	return error;
}

/** @param {string} message @param {string} code @param {Record<string, unknown>} [extra] */
export function throwLlmError(message, code, extra) {
	throw llmError(message, code, extra);
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function assertUsableApiKey(value) {
	const key = typeof value === "string" ? value.trim() : "";
	if (key.length === 0) throwLlmError("no API key is configured", "MISSING_CREDENTIAL");
	// HTTP header values cannot carry spaces/controls. Rejecting here produces a
	// clear failure instead of a provider-side parse error.
	if (!/^[\x21-\x7E]+$/.test(key)) {
		throwLlmError("the API key contains characters no HTTP header can carry", "INVALID_CREDENTIAL");
	}
	return key;
}

let cachedUserAgent;

/**
 * The harness attribution `User-Agent` every provider request sends.
 * Mirrors `@deepseek-ai/dsh-llm`'s public identity without importing it.
 * @returns {{ "user-agent": string }}
 */
export function attributionHeaders() {
	if (cachedUserAgent === undefined) {
		let version = "0.3.0";
		try {
			const dir = process.env.DSH_INSTALL_DIR;
			if (typeof dir === "string" && dir.length > 0) {
				const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
				if (typeof manifest.version === "string" && manifest.version.length > 0) version = manifest.version;
			}
		} catch {
			// A non-standard host layout keeps the baseline token rather than
			// omitting attribution entirely.
		}
		const suffix = process.env.DSH_USER_AGENT_SUFFIX;
		const base = `deepseek-harness/${version} (+https://github.com/deepseek-ai/deepseek-harness)`;
		cachedUserAgent = typeof suffix === "string" && suffix.length > 0 ? `${base} ${suffix}` : base;
	}
	return { "user-agent": cachedUserAgent };
}

/** @param {unknown} message */
export function isQuotaExceededError(message) {
	return typeof message === "string" && /quota|insufficient_quota|out of credits|credit balance/i.test(message);
}
