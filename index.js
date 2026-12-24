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
import { createLiveAdapter } from "./lib/live-adapter.js";
import { LIVE_ROUTE, fetchLiveModels, partitionLiveModels } from "./lib/live-models.js";

export const name = "@puf147/dsh-opencode-go";

/** The usage route needs the browser carrier; the delta route needs the LLM registry. */
export const inject = ["webServer", "llm"];

const ROUTE = "/dsh-opencode-go/usage";
const LIVE_ROUTE_PATH = "/dsh-opencode-go/live-models";
const LIVE_REFRESH_MS = 6 * 60 * 60 * 1000;
const LIVE_RETRY_MIN_MS = 5000;
const LIVE_RETRY_MAX_MS = 5 * 60 * 1000;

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

	/** @type {import("./lib/live-models.js").LiveModel[]} */
	let liveModels = [];
	/** @type {import("@deepseek-ai/dsh-llm/types").AdapterRegistrationHandle|null} */
	let liveRegistration = null;
	let liveFetchedAt = null;
	let liveError = null;
	let liveCount = 0;
	let liveStaticCount = 0;
	let liveBusy = false;
	let disposed = false;
	/** @type {ReturnType<typeof setTimeout>|null} */
	let liveRetryTimer = null;
	let liveRetryDelay = LIVE_RETRY_MIN_MS;

	function clearLiveRetry() {
		if (liveRetryTimer !== null) {
			clearTimeout(liveRetryTimer);
			liveRetryTimer = null;
		}
		liveRetryDelay = LIVE_RETRY_MIN_MS;
	}

	function scheduleLiveRetry() {
		if (disposed || liveRetryTimer !== null) return;
		const delay = liveRetryDelay;
		liveRetryDelay = Math.min(liveRetryDelay * 2, LIVE_RETRY_MAX_MS);
		liveRetryTimer = setTimeout(() => {
			liveRetryTimer = null;
			void refreshLive();
		}, delay);
	}

	const liveAdapter = createLiveAdapter({
		getModels: () => liveModels,
		resolveApiKey: () => resolveApiKey(ctx, config.apiKeyEnv),
		resolveAttachments: () => ctx.get("attachments")
	});

	/**
	 * Read the live catalog and move only models the installed pi-ai catalog
	 * does not own onto the delta route. A failed refresh keeps the previous
	 * successful delta; a missing key withdraws the route.
	 */
	async function refreshLive() {
		if (liveBusy || disposed) return;
		liveBusy = true;
		try {
			const apiKey = await resolveApiKey(ctx, config.apiKeyEnv);
			if (apiKey === undefined) {
				liveModels = [];
				liveCount = 0;
				liveError = `credential ${config.apiKeyEnv} is not configured`;
				if (liveRegistration !== null) {
					liveRegistration();
					liveRegistration = null;
				}
				scheduleLiveRetry();
				return;
			}
			const live = await fetchLiveModels({
				baseURL: config.baseURL,
				apiKey,
				timeoutMs: config.timeoutMs
			});
			const partitioned = partitionLiveModels(live);
			if (disposed) return;
			liveModels = partitioned.delta;
			liveCount = partitioned.liveCount;
			liveStaticCount = partitioned.staticCount;
			liveFetchedAt = Date.now();
			liveError = null;
			if (liveModels.length > 0) {
				if (liveRegistration === null) {
					liveRegistration = ctx.llm.registerAdapter([LIVE_ROUTE], liveAdapter);
				} else {
					liveRegistration.replace([LIVE_ROUTE]);
				}
			} else if (liveRegistration !== null) {
				liveRegistration();
				liveRegistration = null;
			}
			clearLiveRetry();
		} catch (error) {
			liveError = redactSecrets(error instanceof Error ? error.message : String(error));
			scheduleLiveRetry();
		} finally {
			liveBusy = false;
		}
	}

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

	// The delta route is intentionally dormant while OpenCode GO and pi-ai
	// advertise the same catalog (the usual case). It appears only when the
	// live listing contains an id the installed catalog does not.
	if (ctx.llm !== undefined) {
		ctx.effect(() => {
			disposed = false;
			const timer = setInterval(() => { void refreshLive(); }, LIVE_REFRESH_MS);
			void refreshLive();
			return () => {
				disposed = true;
			clearInterval(timer);
			if (liveRetryTimer !== null) {
				clearTimeout(liveRetryTimer);
				liveRetryTimer = null;
			}
			if (liveRegistration !== null) {
					liveRegistration();
					liveRegistration = null;
				}
			};
		}, "dsh-opencode-go: live model refresh");
		// The credentials service can mount after this plugin; refresh as soon as
		// it is available instead of waiting for the six-hour heartbeat.
		if (typeof ctx.inject === "function") {
			ctx.inject(["credentials"], () => {
				void refreshLive();
			});
		}
	}

	ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		path: LIVE_ROUTE_PATH,
		handler: async (req, res) => {
			if (req.method === "POST") await refreshLive();
			sendJson(res, 200, {
				ok: liveError === null,
				route: liveRegistration === null ? null : LIVE_ROUTE,
				delta: liveModels.map((model) => ({
					id: model.id,
					name: model.name,
					protocol: model.protocol,
					baseUrl: model.baseUrl,
					contextWindow: model.contextWindow,
					maxTokens: model.maxTokens
				})),
				liveCount,
				staticCount: liveStaticCount,
				fetchedAt: liveFetchedAt === null ? null : new Date(liveFetchedAt).toISOString(),
				error: liveError
			});
		}
	}), "dsh-opencode-go: live model status route");
}
