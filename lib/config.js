// @ts-check
/**
 * Bundle configuration for @puf147/dsh-opencode-go.
 *
 * The defaults deliberately mirror the built-in `opencode-go` route: the
 * official OpenCode GO gateway and the `OPENCODE_GO_API_KEY` credential ref.
 * A profile that uses another gateway or another credential name can override
 * either field in `cordis.patch.yml`.
 *
 * This module intentionally has no dependency on a schema package: a
 * directory-installed plugin resolves modules from its real checkout, where a
 * profile dependency would not be visible. `apply` normalizes the row config
 * itself, so a malformed value still fails activation with a clear message.
 */

export const DEFAULTS = Object.freeze({
	baseURL: "https://opencode.ai/zen/go",
	apiKeyEnv: "OPENCODE_GO_API_KEY",
	/** Client poll period, in seconds. The host reuses one read for half of it. */
	refreshSeconds: 60,
	timeoutMs: 15000
});

/** @param {unknown} value @param {number} fallback @param {number} min @param {number} max */
function boundedNumber(value, fallback, min, max) {
	const parsed = typeof value === "number"
		? value
		: typeof value === "string" && value.trim().length > 0 ? Number(value) : Number.NaN;
	if (!Number.isFinite(parsed)) return fallback;
	return Math.min(max, Math.max(min, Math.round(parsed)));
}

/**
 * Normalize one bundle config into the exact shape `apply` reads.
 * Invalid input throws: a plugin row that names a malformed URL or credential
 * ref should fail at activation instead of issuing requests to a nonsense
 * endpoint.
 * @param {unknown} input
 */
export function normalizeConfig(input) {
	const source = input !== null && typeof input === "object" && !Array.isArray(input)
		? /** @type {Record<string, unknown>} */ (input)
		: {};

	const rawBase = typeof source.baseURL === "string" ? source.baseURL.trim() : "";
	const baseURL = (rawBase.length > 0 ? rawBase : DEFAULTS.baseURL).replace(/\/+$/, "");
	if (!/^https?:\/\//i.test(baseURL)) {
		throw new TypeError("baseURL must start with http:// or https://");
	}

	const rawRef = typeof source.apiKeyEnv === "string" ? source.apiKeyEnv.trim() : "";
	const apiKeyEnv = rawRef.length > 0 ? rawRef : DEFAULTS.apiKeyEnv;
	if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(apiKeyEnv)) {
		throw new TypeError("apiKeyEnv must be an environment-variable style name, such as OPENCODE_GO_API_KEY");
	}

	return {
		baseURL,
		apiKeyEnv,
		refreshSeconds: boundedNumber(source.refreshSeconds, DEFAULTS.refreshSeconds, 15, 3600),
		timeoutMs: boundedNumber(source.timeoutMs, DEFAULTS.timeoutMs, 1000, 120000)
	};
}
