// @ts-check
/**
 * OpenCode GO plan quota (host half).
 *
 * OpenCode GO reports the subscription's usage on the same gateway that serves
 * the models: `GET {gateway}/v1/usage`, authenticated with the same API key.
 * The live response is one object per rolling window:
 *
 *   { "usage": {
 *       "rolling": { "status": "ok", "percent": 1,  "resetsAt": "2026-12-13T10:00:05.000Z" },
 *       "weekly":  { "status": "ok", "percent": 31, "resetsAt": "2026-12-14T00:00:00.000Z" },
 *       "monthly": { "status": "ok", "percent": 41, "resetsAt": "2026-12-23T16:50:07.000Z" }
 *   } }
 *
 * `percent` is quota USED, so the panel can draw either side. This module
 * publishes both `usedPercent` and `remainingPercent` once, keeping the
 * subtraction and the 0..100 clamp out of the browser.
 *
 * @module @puf147/dsh-opencode-go/usage
 */

import { redactSecrets } from "./redact.js";

/** Path of the quota endpoint, relative to the wire base (which carries `/v1`). */
export const USAGE_PATH = "/usage";

/** Known windows in reset-cadence order: shortest window first. */
export const WINDOW_ORDER = Object.freeze(["rolling", "weekly", "monthly"]);

/**
 * The quota URL for a configured gateway base.
 *
 * `baseURL` normally has no version segment (`https://opencode.ai/zen/go`), but
 * a user may paste the wire base (`.../v1`), so normalize rather than append a
 * second segment.
 * @param {string} baseURL
 * @returns {string}
 */
export function usageEndpoint(baseURL) {
	const base = String(baseURL ?? "").replace(/\/+$/, "");
	const versioned = /\/v\d+$/.test(base) ? base : `${base}/v1`;
	return `${versioned}${USAGE_PATH}`;
}

/**
 * A percentage the UI can draw: finite, clamped to 0..100, at most two
 * decimals so a float from a relay does not leak `33.333333%` into a label.
 * @param {unknown} value
 * @returns {number|undefined}
 */
function usablePercent(value) {
	const parsed = typeof value === "number"
		? value
		: typeof value === "string" && value.trim().length > 0 ? Number(value) : Number.NaN;
	if (!Number.isFinite(parsed)) return undefined;
	return Math.round(Math.max(0, Math.min(100, parsed)) * 100) / 100;
}

/**
 * A reset instant. Accepts the ISO strings the gateway sends as well as Unix
 * seconds/milliseconds from older shapes. `0` means "no reset scheduled", not
 * the epoch.
 * @param {unknown} value
 * @returns {string|null}
 */
function resetInstant(value) {
	if (typeof value === "number" && Number.isFinite(value)) {
		if (value <= 0) return null;
		return new Date(value < 1e11 ? value * 1000 : value).toISOString();
	}
	if (typeof value === "string" && value.trim().length > 0) {
		const parsed = Date.parse(value);
		if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
	}
	return null;
}

/**
 * @typedef {object} UsageWindow
 * @property {string} id
 * @property {string} label
 * @property {number} usedPercent
 * @property {number} remainingPercent
 * @property {string|null} status
 * @property {string|null} resetsAt
 */

/**
 * @param {string} id
 * @param {unknown} value
 * @returns {UsageWindow|null}
 */
function readWindow(id, value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	const window = /** @type {Record<string, unknown>} */ (value);
	const used = usablePercent(
		window.percent ?? window.usedPercent ?? window.used_percent
	);
	// A window without a usable percentage has nothing to draw: dropping it is
	// honest, showing 0% would claim the quota is untouched.
	if (used === undefined) return null;
	const reportedRemaining = usablePercent(
		window.remainingPercent ?? window.remaining_percent ?? window.remaining
	);
	const remaining = reportedRemaining !== undefined
		? reportedRemaining
		: Math.round((100 - used) * 100) / 100;
	return {
		id,
		label: typeof window.label === "string" && window.label.length > 0 ? window.label : id,
		usedPercent: used,
		remainingPercent: remaining,
		status: typeof window.status === "string" && window.status.length > 0 ? window.status : null,
		resetsAt: resetInstant(window.resetsAt)
	};
}

/**
 * Normalize the gateway payload into the only shape the browser draws. Known
 * windows come first (rolling -> weekly -> monthly); any window a future
 * gateway adds is appended, so a new cadence appears without a plugin release.
 *
 * The `usage` envelope is unwrapped when present, but a bare window map is
 * accepted too — that is what the same endpoint returned in earlier builds.
 * @param {unknown} payload
 * @returns {{ windows: UsageWindow[] }}
 */
export function normalizeUsagePayload(payload) {
	const source = payload !== null && typeof payload === "object"
		? /** @type {Record<string, unknown>} */ (payload)
		: {};
	const raw = source.usage !== null && typeof source.usage === "object" && !Array.isArray(source.usage)
		? /** @type {Record<string, unknown>} */ (source.usage)
		: source;
	/** @type {UsageWindow[]} */
	const windows = [];
	const seen = new Set();
	/** @param {string} id */
	const collect = (id) => {
		if (seen.has(id)) return;
		seen.add(id);
		const window = readWindow(id, raw[id]);
		if (window !== null) windows.push(window);
	};
	for (const id of WINDOW_ORDER) collect(id);
	for (const id of Object.keys(raw)) {
		if (!WINDOW_ORDER.includes(id)) collect(id);
	}
	return { windows };
}

/**
 * An error carrying the upstream status and the coarse kind the route maps to
 * an HTTP status, so the panel can distinguish a bad key from a plan problem
 * from a generic outage.
 * @param {number} status
 * @param {"auth"|"entitlement"|"upstream"|"shape"} kind
 * @param {string} message
 */
function usageError(status, kind, message) {
	const error = /** @type {Error & { status?: number, kind?: string }} */ (new Error(message));
	error.status = status;
	error.kind = kind;
	return error;
}

/**
 * Read the plan quota for one credential.
 * @param {object} input
 * @param {string} input.baseURL
 * @param {string} input.apiKey
 * @param {number} [input.timeoutMs]
 * @param {typeof fetch} [input.fetchImpl] injectable for tests
 * @returns {Promise<{ ok: true, windows: UsageWindow[] }>}
 */
export async function fetchPlanUsage({ baseURL, apiKey, timeoutMs = 15000, fetchImpl = fetch }) {
	const url = usageEndpoint(baseURL);
	let res;
	try {
		res = await fetchImpl(url, {
			headers: { accept: "application/json", authorization: `Bearer ${apiKey}` },
			signal: AbortSignal.timeout(timeoutMs)
		});
	} catch (error) {
		throw usageError(0, "upstream", `usage request failed: ${redactSecrets(error instanceof Error ? error.message : String(error), apiKey)}`);
	}
	if (!res.ok) {
		const body = await res.text().catch(() => "");
		let detail = body.slice(0, 200);
		try {
			const parsed = JSON.parse(body);
			if (typeof parsed?.error?.message === "string" && parsed.error.message.length > 0) detail = parsed.error.message;
		} catch {
			// non-JSON body — keep the raw excerpt
		}
		detail = redactSecrets(detail, apiKey);
		if (res.status === 401) throw usageError(401, "auth", "the gateway rejected the credential (HTTP 401)");
		if (res.status === 403) throw usageError(403, "entitlement", "no active OpenCode GO plan on this account (HTTP 403)");
		throw usageError(res.status, "upstream", `usage gateway error (HTTP ${res.status})${detail.length > 0 ? `: ${detail}` : ""}`);
	}
	const payload = await res.json().catch(() => null);
	const view = normalizeUsagePayload(payload);
	if (view.windows.length === 0) {
		throw usageError(0, "shape", "the gateway returned no usable usage windows");
	}
	return { ok: true, ...view };
}
