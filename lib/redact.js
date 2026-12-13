// @ts-check
/**
 * Error-message redaction for the host → browser boundary.
 *
 * The API key is sent only in the host's outbound request, but an upstream
 * error body can echo it, and that message is forwarded to the browser. Scrub
 * the common key shapes (and the exact configured value when known) before an
 * error leaves the host.
 */

/** Key-shaped strings that should never cross into a response body. */
const PATTERNS = Object.freeze([
	[/(oc_sk_)[A-Za-z0-9_-]+/g, "$1[redacted]"],
	[/(sk-)[A-Za-z0-9_-]{8,}/g, "$1[redacted]"],
	[/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[redacted]"],
	[/((?:authorization|api[_-]?key|secret|token)\s*["']?\s*[:=]\s*["']?)(?:(?:Bearer|Basic)\s+)?[A-Za-z0-9._~+/=-]{8,}/gi, "$1[redacted]"]
]);

/**
 * @param {unknown} value
 * @param {string} [exact] the resolved key, when available
 * @returns {string}
 */
export function redactSecrets(value, exact) {
	let text = String(value ?? "");
	if (typeof exact === "string" && exact.length >= 8) text = text.split(exact).join("[redacted]");
	for (const [pattern, replacement] of PATTERNS) text = text.replace(pattern, replacement);
	return text;
}
