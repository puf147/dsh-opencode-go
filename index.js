// @ts-check
/**
 * @puf147/dsh-opencode-go — host half.
 *
 * One job: resolve this profile's OpenCode GO credential, read
 * `GET {gateway}/v1/usage` on the host, and hand the browser a normalized
 * window list. The API key never reaches the page.
 *
 * `GET  /dsh-opencode-go/usage` — cached read shared by every tab.
 * `POST /dsh-opencode-go/usage` — bypass the cache (the panel's button).
 *
 * Surfaces:
 * - Compact quota strip in `conversation.composer.dock` (Client half).
 */

import { normalizeConfig } from "./lib/config.js";
import { fetchPlanUsage } from "./lib/usage.js";
import { redactSecrets } from "./lib/redact.js";

export const name = "@puf147/dsh-opencode-go";

/** The route needs the browser HTTP carrier. Credentials are optional. */
export const inject = ["webServer"];

const ROUTE = "/dsh-opencode-go/usage";

/**
 * @param {import("http").ServerResponse} res
 * @param {number} status
 * @param {Record<string, unknown>} body
 */
function sendJson(res, status, body) {
	res.statusCode = status;
	res.setHeader("content-type", "application/json; charset=utf-8");
	res.setHeader("cache-control", "no-store");
	res.end(JSON.stringify(body));
}

/**
 * Read one credential through the mounted store, falling back to the host
 * process environment only when the composition mounts no store.
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {string} ref
 * @returns {Promise<string|undefined>}
 */
async function resolveApiKey(ctx, ref) {
	const credentials = ctx.get("credentials");
	if (credentials !== undefined) {
		const hit = await credentials.resolve(ref);
		const value = /** @type {any} */ (hit)?.value;
		if (typeof value === "string" && value.trim().length > 0) return value.trim();
		return undefined;
	}
	const ambient = typeof process !== "undefined" ? process.env[ref] : undefined;
	return typeof ambient === "string" && ambient.trim().length > 0 ? ambient.trim() : undefined;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {unknown} rawConfig
 */
export function apply(ctx, rawConfig = {}) {
	const config = normalizeConfig(rawConfig);
	/**
	 * How long one gateway read is reused for background polls. A manual refresh
	 * (POST) always bypasses it.
	 */
	const cacheMs = Math.max(15000, Math.min(60000, Math.round(config.refreshSeconds * 500)));
	/**
	 * @type {{ at: number, value: { ok: true, windows: import("./lib/usage.js").UsageWindow[] } }|null}
	 */
	let cache = null;

	ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		path: ROUTE,
		handler: async (req, res) => {
			const forced = req.method === "POST";
			try {
				const now = Date.now();
				if (!forced && cache !== null && now - cache.at < cacheMs) {
					sendJson(res, 200, {
						...cache.value,
						cached: true,
						fetchedAt: new Date(cache.at).toISOString(),
						refreshMs: config.refreshSeconds * 1000
					});
					return;
				}

				const apiKey = await resolveApiKey(ctx, config.apiKeyEnv);
				if (apiKey === undefined) {
					sendJson(res, 400, {
						ok: false,
						code: "missing-credential",
						ref: config.apiKeyEnv,
						error: `credential ${config.apiKeyEnv} is not configured`
					});
					return;
				}

				const value = await fetchPlanUsage({
					baseURL: config.baseURL,
					apiKey,
					timeoutMs: config.timeoutMs
				});
				cache = { at: Date.now(), value };
				sendJson(res, 200, {
					...value,
					cached: false,
					fetchedAt: new Date().toISOString(),
					refreshMs: config.refreshSeconds * 1000
				});
			} catch (error) {
				const status = /** @type {any} */ (error)?.status;
				const code = /** @type {any} */ (error)?.kind;
				sendJson(res, status === 401 || status === 403 ? status : 502, {
					ok: false,
					code: typeof code === "string" ? code : "upstream",
					error: redactSecrets(error instanceof Error ? error.message : String(error))
				});
			}
		}
	}), "dsh-opencode-go: usage route");
}
