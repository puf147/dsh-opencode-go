window.__ModuleLoader__.load({
	id: "@puf147/dsh-opencode-go",
	factory(require) {
		const React = require("react");
		const h = React.createElement;
		const NS = "dsh-opencode-go";
		const ENDPOINT = "/dsh-opencode-go/usage";
		const DEFAULT_REFRESH_MS = 60000;

		/** The three windows the panel keeps on screen, in reset-cadence order. */
		const WINDOWS = [
			{ id: "rolling", labelKey: "window.rolling", fullKey: "window.rolling.full" },
			{ id: "weekly", labelKey: "window.weekly", fullKey: "window.weekly.full" },
			{ id: "monthly", labelKey: "window.monthly", fullKey: "window.monthly.full" }
		];

		const zh = {
			meta: {
				title: "OpenCode GO 额度",
				description: "在输入框下方常驻一条紧凑的 OpenCode GO 额度条，位于上下文占用计的右侧；并排显示 5 小时、1 周、每月三个窗口的百分比。鼠标悬停或点击会向上展开详情：三行额度、各自的条形、剩余比例与重置时间，以及本次刷新时间；面板内可手动刷新，平时每 60 秒自动刷新。API key 只由宿主读取并请求网关，不会进入浏览器。面板需要已配置 OPENCODE_GO_API_KEY，且账户有可用的 OpenCode GO 套餐；关闭或移除插件后额度读取与面板同时消失。"
			},
			title: "OpenCode GO 额度",
			aria: "OpenCode GO 额度",
			"panel.title": "OpenCode GO 额度",
			"panel.expand": "展开额度详情",
			"panel.refresh": "刷新额度",
			"panel.updated": "刷新于 {time}",
			"panel.reset": "{time} 重置",
			"panel.remaining": "剩余 {pct}%",
			"window.rolling": "5h",
			"window.rolling.full": "5 小时滚动窗口",
			"window.weekly": "1周",
			"window.weekly.full": "每周窗口",
			"window.monthly": "每月",
			"window.monthly.full": "每月额度",
			refresh: "刷新额度",
			"refresh.retry": "重试刷新",
			loading: "读取中…",
			updated: "更新于 {time}",
			tip: "{label} · {pct}%（剩余 {left}%）",
			"tip.reset": "{label} · {pct}% · {time} 重置",
			stale: "数据可能已过期：{msg}",
			"error.title": "额度读取失败：{msg}",
			"error.missing": "未配置凭据 {ref}，请先在“设置 → 模型”里填入 OpenCode GO 的 API key",
			"error.auth": "凭据被网关拒绝（HTTP 401）",
			"error.plan": "账户没有可用的 OpenCode GO 套餐（HTTP 403）",
			"error.shape": "网关返回了无法识别的额度数据",
			"missing.short": "未配置"
		};

		const en = {
			meta: {
				title: "OpenCode GO quota",
				description: "A compact OpenCode GO quota strip below the composer, to the right of the context meter: it shows the 5-hour, weekly, and monthly windows side by side. Hover or click to open a panel above it with three quota rows, bars, remaining percentages, reset times, and the last refresh time; the panel has a manual refresh button and the strip refreshes every 60 seconds. The API key is read by the host and never reaches the browser. It needs OPENCODE_GO_API_KEY and an active OpenCode GO plan; disabling or removing the plugin removes both the readings and the strip."
			},
			title: "OpenCode GO quota",
			aria: "OpenCode GO quota",
			"panel.title": "OpenCode GO quota",
			"panel.expand": "Open quota details",
			"panel.refresh": "Refresh quota",
			"panel.updated": "Updated {time}",
			"panel.reset": "Resets {time}",
			"panel.remaining": "{pct}% left",
			"window.rolling": "5h",
			"window.rolling.full": "5-hour rolling window",
			"window.weekly": "1w",
			"window.weekly.full": "Weekly window",
			"window.monthly": "1m",
			"window.monthly.full": "Monthly pool",
			refresh: "Refresh quota",
			"refresh.retry": "Retry refresh",
			loading: "Reading…",
			updated: "Updated {time}",
			tip: "{label} · {pct}% ({left}% left)",
			"tip.reset": "{label} · {pct}% · resets {time}",
			stale: "Data may be stale: {msg}",
			"error.title": "Quota read failed: {msg}",
			"error.missing": "Credential {ref} is not configured. Add the OpenCode GO API key under Settings → Models.",
			"error.auth": "The gateway rejected the credential (HTTP 401)",
			"error.plan": "No active OpenCode GO plan on this account (HTTP 403)",
			"error.shape": "The gateway returned unrecognized quota data",
			"missing.short": "Not configured"
		};

		const STYLE = `
			.ocgb-root {
				display: inline-flex;
				flex: none;
				order: 2147483647;
				min-width: 0;
			}
			.ocgb {
				box-sizing: border-box;
				display: inline-flex;
				align-items: center;
				gap: 10px;
				height: calc(22px + var(--dsh-content-font-delta-secondary, 0px));
				padding: 0 8px;
				border: 0;
				border-radius: var(--dsw-radius-sm);
				background: transparent;
				color: var(--dsw-alias-label-tertiary);
				font: inherit;
				font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px);
				line-height: 1;
				font-variant-numeric: tabular-nums;
				white-space: nowrap;
				cursor: pointer;
			}
			.ocgb:hover,
			.ocgb[aria-expanded="true"] {
				background: var(--dsw-alias-interactive-bg-hover);
				color: var(--dsw-alias-label-secondary);
			}
			.ocgb:focus-visible {
				outline: 2px solid var(--dsw-alias-brand-primary);
				outline-offset: 1px;
			}
			.ocgb-brand {
				display: inline-flex;
				align-items: center;
				gap: 4px;
				color: var(--dsw-alias-label-tertiary);
			}
			.ocgb-brand-name {
				font-weight: 500;
			}
			.ocgb-dot {
				width: 5px;
				height: 5px;
				border-radius: 50%;
				background: currentColor;
				opacity: .75;
			}
			.ocgb-dot.tone-warn {
				background: var(--dsw-alias-state-warn-primary);
				opacity: 1;
			}
			.ocgb-dot.tone-error {
				background: var(--dsw-alias-state-error-primary);
				opacity: 1;
			}
			.ocgb-seg {
				display: inline-flex;
				align-items: baseline;
				gap: 3px;
			}
			.ocgb-k {
				color: var(--dsw-alias-label-tertiary);
			}
			.ocgb-v {
				color: var(--dsw-alias-label-primary);
				font-weight: 500;
			}
			.ocgb[data-state="loading"] .ocgb-v,
			.ocgb[data-state="error"] .ocgb-v {
				color: var(--dsw-alias-label-secondary);
			}
			.ocgb-panel {
				position: fixed;
				z-index: 1100;
				box-sizing: border-box;
				width: min(268px, calc(100vw - 24px));
				max-height: min(70vh, 380px);
				overflow-y: auto;
				padding: 10px 12px 8px;
				border: 0.5px solid var(--dsw-alias-border-l1);
				border-radius: var(--dsw-radius-lg);
				background: var(--dsw-alias-bg-overlay);
				box-shadow: var(--dsw-elevation-prominent);
				backdrop-filter: var(--dsw-menu-backdrop-filter);
				color: var(--dsw-alias-label-secondary);
				font-size: 12px;
				line-height: 20px;
				font-variant-numeric: tabular-nums;
				right: 16px;
				bottom: 56px;
				right: anchor(right);
				bottom: calc(anchor(top) + 8px);
			}
			.ocgb-panel-head {
				display: flex;
				align-items: center;
				justify-content: space-between;
				gap: 8px;
			}
			.ocgb-panel-title {
				font-weight: 600;
				color: var(--dsw-alias-label-primary);
			}
			.ocgb-panel-refresh {
				display: inline-flex;
				align-items: center;
				justify-content: center;
				width: 22px;
				height: 22px;
				padding: 0;
				border: none;
				border-radius: var(--dsw-radius-sm);
				background: transparent;
				color: var(--dsw-alias-label-tertiary);
				cursor: pointer;
			}
			.ocgb-panel-refresh:hover:not(:disabled) {
				background: var(--dsw-alias-interactive-bg-hover);
				color: var(--dsw-alias-label-secondary);
			}
			.ocgb-panel-refresh:focus-visible {
				outline: 2px solid var(--dsw-alias-brand-primary);
				outline-offset: 1px;
			}
			.ocgb-panel-refresh:disabled { cursor: default; }
			.ocgb-panel-refresh.is-loading svg { animation: ocgb-spin .9s linear infinite; }
			.ocgb-row {
				padding: 5px 0 3px;
			}
			.ocgb-row + .ocgb-row {
				border-top: 0.5px solid var(--dsw-alias-border-l1);
			}
			.ocgb-row-head {
				display: flex;
				align-items: baseline;
				justify-content: space-between;
				gap: 8px;
			}
			.ocgb-row-label {
				color: var(--dsw-alias-label-secondary);
			}
			.ocgb-row-value {
				color: var(--dsw-alias-label-primary);
				font-weight: 500;
			}
			.ocgb-row-track {
				height: 3px;
				margin-top: 5px;
				border-radius: 999px;
				background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 22%, transparent);
				overflow: hidden;
			}
			.ocgb-row-fill {
				height: 100%;
				border-radius: 999px;
				background: var(--dsw-alias-state-success-primary);
				transition: width .35s ease, background .2s ease;
			}
			.ocgb-row-fill.tone-warn { background: var(--dsw-alias-state-warn-primary); }
			.ocgb-row-fill.tone-error { background: var(--dsw-alias-state-error-primary); }
			.ocgb-row-fill.tone-idle { background: var(--dsw-alias-state-idle-primary); }
			.ocgb-row-meta {
				display: flex;
				align-items: baseline;
				justify-content: space-between;
				gap: 8px;
				margin-top: 4px;
				font-size: 10px;
				line-height: 14px;
				color: var(--dsw-alias-label-tertiary);
			}
			.ocgb-panel-foot {
				display: flex;
				align-items: baseline;
				justify-content: space-between;
				gap: 8px;
				margin-top: 6px;
				padding-top: 6px;
				border-top: 0.5px solid var(--dsw-alias-border-l1);
				font-size: 10px;
				line-height: 14px;
				color: var(--dsw-alias-label-tertiary);
			}
			.ocgb-panel-error {
				margin-top: 6px;
				color: var(--dsw-alias-state-error-primary);
				font-size: 11px;
				line-height: 15px;
				overflow-wrap: anywhere;
			}
			.ocgb-sr {
				position: absolute;
				width: 1px;
				height: 1px;
				margin: -1px;
				padding: 0;
				border: 0;
				overflow: hidden;
				clip: rect(0 0 0 0);
				white-space: nowrap;
			}
			@keyframes ocgb-spin { to { transform: rotate(360deg); } }
			@media (max-width: 560px) {
				.ocgb { gap: 8px; padding: 0 2px; }
				.ocgb-brand { display: none; }
			}
			@media (prefers-reduced-motion: reduce) {
				.ocgb-row-fill { transition: none; }
				.ocgb-panel-refresh.is-loading svg { animation: none; }
			}
		`;

		/** @param {string} iso */
		function formatTime(iso) {
			const date = new Date(iso);
			if (!Number.isFinite(date.getTime())) return "";
			return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
		}

		/** @param {string} iso */
		function formatReset(iso) {
			const date = new Date(iso);
			if (!Number.isFinite(date.getTime())) return "";
			const now = Date.now();
			const sameDay = new Date(now).toDateString() === date.toDateString();
			return date.toLocaleString(undefined, sameDay
				? { hour: "2-digit", minute: "2-digit" }
				: { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
		}

		/**
		 * @param {unknown} value
		 * @returns {number|null}
		 */
		function usedOf(value) {
			if (value === null || typeof value !== "object") return null;
			const entry = /** @type {{ usedPercent?: unknown, remainingPercent?: unknown }} */ (value);
			if (typeof entry.usedPercent === "number" && Number.isFinite(entry.usedPercent)) return entry.usedPercent;
			// Older normalized payloads carry only the remaining side.
			if (typeof entry.remainingPercent === "number" && Number.isFinite(entry.remainingPercent)) {
				return 100 - entry.remainingPercent;
			}
			return null;
		}

		/**
		 * @param {number|null} percent
		 */
		function toneOf(percent) {
			if (percent === null) return "idle";
			if (percent >= 80) return "error";
			if (percent >= 50) return "warn";
			return "ok";
		}

		const inject = ["slots", "locale"];

		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-opencode-go: dictionaries");
			const t = ctx.locale.bind(NS);

			ctx.effect(() => {
				if (typeof document === "undefined") return () => {};
				const style = document.createElement("style");
				style.setAttribute("data-plugin", NS);
				style.textContent = STYLE;
				document.head.appendChild(style);
				return () => { style.remove(); };
			}, "dsh-opencode-go: styles");

			function BalanceStrip(props) {
				const [data, setData] = React.useState(null);
				const [error, setError] = React.useState(null);
				const [loading, setLoading] = React.useState(true);
				const [spinning, setSpinning] = React.useState(true);
				const [errorKind, setErrorKind] = React.useState(null);
				const [pinned, setPinned] = React.useState(false);
				const [hovering, setHovering] = React.useState(false);
				const [refreshMs, setRefreshMs] = React.useState(DEFAULT_REFRESH_MS);
				const alive = React.useRef(true);
				const busy = React.useRef(false);
				const lastAt = React.useRef(0);
				const hasData = React.useRef(false);
				const rootRef = React.useRef(null);
				const panelRef = React.useRef(null);
				const hoverTimer = React.useRef(0);
				const anchorName = "--ocgb-" + React.useId().replace(/[^\w-]/g, "");
				const Portal = props !== null && typeof props === "object" && typeof props.useDocumentPortal === "function"
					? props.useDocumentPortal()
					: null;
				const open = pinned || hovering;

				const closeAll = React.useCallback(() => {
					setPinned(false);
					setHovering(false);
				}, []);

				const scheduleHover = React.useCallback((value, delay) => {
					window.clearTimeout(hoverTimer.current);
					hoverTimer.current = window.setTimeout(() => { setHovering(value); }, delay);
				}, []);

				const load = React.useCallback(async (force) => {
					if (busy.current) return;
					busy.current = true;
					setLoading(true);
					// A background poll should not animate the button every minute;
					// only the first read and an explicit refresh look busy.
					if (force || !hasData.current) setSpinning(true);
					let kind = "network";
					try {
						const signal = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
							? AbortSignal.timeout(20000)
							: undefined;
						const res = await fetch(ENDPOINT, {
							method: force ? "POST" : "GET",
							cache: "no-store",
							headers: { accept: "application/json" },
							...(signal === undefined ? {} : { signal })
						});
						const json = await res.json().catch(() => null);
						if (!alive.current) return;
						if (!res.ok || json === null || json.ok !== true) {
							const code = json && typeof json.code === "string" ? json.code : "";
							kind = code.length > 0 ? code : "upstream";
							const translated = code === "missing-credential"
								? t("error.missing", { ref: (json && json.ref) || "OPENCODE_GO_API_KEY" })
								: code === "auth" ? t("error.auth")
									: code === "entitlement" ? t("error.plan")
										: code === "shape" ? t("error.shape")
											: (json && typeof json.error === "string" && json.error.length > 0 ? json.error : "HTTP " + res.status);
							throw new Error(translated);
						}
						setData(json);
						setError(null);
						setErrorKind(null);
						hasData.current = true;
						lastAt.current = Date.now();
						if (typeof json.refreshMs === "number" && json.refreshMs >= 15000) setRefreshMs(json.refreshMs);
					} catch (caught) {
						if (!alive.current) return;
						setError(caught instanceof Error ? caught.message : String(caught));
						setErrorKind(kind);
					} finally {
						busy.current = false;
						if (alive.current) {
							setLoading(false);
							setSpinning(false);
						}
					}
				}, [t]);

				React.useEffect(() => {
					alive.current = true;
					void load(false);
					return () => { alive.current = false; };
				}, [load]);

				React.useEffect(() => {
					const timer = window.setInterval(() => {
						if (typeof document === "undefined" || document.visibilityState === "visible") void load(false);
					}, refreshMs);
					return () => window.clearInterval(timer);
				}, [load, refreshMs]);

				React.useEffect(() => {
					if (typeof document === "undefined") return undefined;
					const onVisibility = () => {
						if (document.visibilityState === "visible" && Date.now() - lastAt.current >= refreshMs) void load(false);
					};
					document.addEventListener("visibilitychange", onVisibility);
					return () => document.removeEventListener("visibilitychange", onVisibility);
				}, [load, refreshMs]);

				React.useEffect(() => () => {
					window.clearTimeout(hoverTimer.current);
				}, []);

				React.useEffect(() => {
					if (!open || typeof document === "undefined") return undefined;
					const onPointerDown = (event) => {
						const target = event.target;
						if (target instanceof Node) {
							if (rootRef.current !== null && rootRef.current.contains(target)) return;
							if (panelRef.current !== null && panelRef.current.contains(target)) return;
						}
						closeAll();
					};
					const onKeyDown = (event) => {
						if (event.key === "Escape") closeAll();
					};
					const onResize = () => { closeAll(); };
					document.addEventListener("pointerdown", onPointerDown, true);
					document.addEventListener("keydown", onKeyDown);
					window.addEventListener("resize", onResize);
					return () => {
						document.removeEventListener("pointerdown", onPointerDown, true);
						document.removeEventListener("keydown", onKeyDown);
						window.removeEventListener("resize", onResize);
					};
				}, [open, closeAll]);

				const windows = data !== null && Array.isArray(data.windows) ? data.windows : [];
				/** @type {Record<string, unknown>} */
				const byId = {};
				for (const entry of windows) {
					if (entry !== null && typeof entry === "object" && typeof entry.id === "string") byId[entry.id] = entry;
				}

				const updatedAt = data !== null && typeof data.fetchedAt === "string" ? formatTime(data.fetchedAt) : "";
				const rowsData = WINDOWS.map((spec) => {
					const entry = byId[spec.id];
					const percent = usedOf(entry);
					const reportedLeft = entry !== null && typeof entry === "object" && typeof entry.remainingPercent === "number"
						? Math.round(entry.remainingPercent)
						: null;
					const resetsAt = entry !== null && typeof entry === "object" && typeof entry.resetsAt === "string"
						? entry.resetsAt
						: null;
					const resetText = resetsAt !== null ? formatReset(resetsAt) : "";
					const rounded = percent === null ? null : Math.round(percent);
					const left = reportedLeft !== null
						? reportedLeft
						: rounded === null ? null : Math.max(0, Math.min(100, 100 - rounded));
					const baseTip = rounded === null
						? t(spec.fullKey)
						: resetText.length > 0
							? t("tip.reset", { label: t(spec.fullKey), pct: rounded, time: resetText })
							: t("tip", { label: t(spec.fullKey), pct: rounded, left: left === null ? "?" : left });
					return {
						spec,
						rounded,
						left,
						resetText,
						tone: toneOf(rounded),
						tip: error !== null ? baseTip + " · " + t("stale", { msg: error }) : baseTip
					};
				});
				const maxUsed = rowsData.reduce((max, row) => {
					if (row.rounded === null) return max;
					return max === null ? row.rounded : Math.max(max, row.rounded);
				}, null);
				const missing = data === null && error !== null && errorKind === "missing-credential";
				const dotTone = error !== null ? "error" : toneOf(maxUsed);
				const summary = rowsData
					.map((row) => t(row.spec.labelKey) + " " + (row.rounded === null ? "--" : row.rounded + "%"))
					.join(" · ");
				const triggerTip = error !== null
					? t("error.title", { msg: error }) + " · " + t("panel.expand")
					: data === null
						? t("loading")
						: summary + " · " + t("panel.expand");

				const refreshButton = h("button", {
					type: "button",
					className: "ocgb-panel-refresh" + (spinning ? " is-loading" : ""),
					onClick: () => { void load(true); },
					disabled: loading,
					title: error !== null ? t("refresh.retry") : t("panel.refresh"),
					"aria-label": error !== null ? t("refresh.retry") : t("panel.refresh"),
					"aria-busy": loading ? "true" : undefined
				},
					h("svg", { viewBox: "0 0 16 16", width: 13, height: 13, "aria-hidden": true },
						h("path", {
							d: "M13.5 8a5.5 5.5 0 1 1-1.61-3.89M13.5 2.75V6H10.25",
							fill: "none",
							stroke: "currentColor",
							strokeWidth: 1.6,
							strokeLinecap: "round",
							strokeLinejoin: "round"
						})
					)
				);

				const toggle = () => {
					window.clearTimeout(hoverTimer.current);
					if (pinned) {
						setPinned(false);
						setHovering(false);
					} else {
						setPinned(true);
					}
				};

				const trigger = h("button", {
					type: "button",
					className: "ocgb",
					"aria-haspopup": "dialog",
					"aria-expanded": open ? "true" : "false",
					"aria-label": triggerTip,
					title: open ? undefined : triggerTip,
					"data-state": error !== null ? "error" : data !== null ? "ok" : "loading",
					onClick: toggle,
					onPointerEnter: () => { scheduleHover(true, 120); },
					onPointerLeave: () => { scheduleHover(false, 200); }
				},
					h("span", { className: "ocgb-brand", "aria-hidden": true },
						h("span", { className: "ocgb-dot tone-" + dotTone }),
						h("span", { className: "ocgb-brand-name" }, "GO")
					),
					missing
						? h("span", { className: "ocgb-k" }, t("missing.short"))
						: rowsData.map((row) => h("span", { className: "ocgb-seg", key: row.spec.id },
							h("span", { className: "ocgb-k" }, t(row.spec.labelKey)),
							h("span", { className: "ocgb-v" }, row.rounded === null ? "--" : row.rounded + "%")
						))
				);

				const panel = h("div", {
					ref: panelRef,
					className: "ocgb-panel",
					role: "dialog",
					"aria-label": t("panel.title"),
					style: { positionAnchor: anchorName },
					onPointerEnter: () => {
						window.clearTimeout(hoverTimer.current);
						setHovering(true);
					},
					onPointerLeave: () => { scheduleHover(false, 200); }
				},
					h("div", { className: "ocgb-panel-head" },
						h("span", { className: "ocgb-panel-title" }, t("panel.title")),
						refreshButton
					),
					...rowsData.map((row) => h("div", {
						className: "ocgb-row",
						key: row.spec.id,
						title: row.tip,
						role: "group",
						"aria-label": row.tip
					},
						h("div", { className: "ocgb-row-head" },
							h("span", { className: "ocgb-row-label" }, t(row.spec.fullKey)),
							h("span", { className: "ocgb-row-value" }, row.rounded === null ? "--" : row.rounded + "%")
						),
						h("div", { className: "ocgb-row-track" },
							h("div", {
								className: "ocgb-row-fill tone-" + row.tone,
								style: {
									width: row.rounded === null ? "0%" : row.rounded + "%",
									minWidth: row.rounded !== null && row.rounded > 0 ? "2px" : undefined
								}
							})
						),
						h("div", { className: "ocgb-row-meta" },
							h("span", null, row.left === null ? "" : t("panel.remaining", { pct: row.left })),
							h("span", null, row.resetText.length > 0 ? t("panel.reset", { time: row.resetText }) : "")
						)
					)),
					error !== null ? h("div", { className: "ocgb-panel-error" }, t("error.title", { msg: error })) : null,
					h("div", { className: "ocgb-panel-foot" },
						h("span", null, data !== null && updatedAt.length > 0
							? t("panel.updated", { time: updatedAt })
							: error === null ? t("loading") : "")
					)
				);

				return h("span", {
					ref: rootRef,
					className: "ocgb-root",
					style: { anchorName }
				},
					trigger,
					open ? (Portal === null ? panel : h(Portal, null, panel)) : null,
					h("span", {
						className: "ocgb-sr",
						role: "status",
						"aria-live": "polite"
					}, error !== null ? t("error.title", { msg: error }) : "")
				);
			}

			ctx.effect(() => {
				ctx.slots.inject("conversation.composer.dock", () => ctx.slots.register({
					name: "conversation.composer.dock",
					id: "dsh-opencode-go",
					order: 20,
					label: "OpenCode GO",
					locale: NS
				}, BalanceStrip));
			}, "dsh-opencode-go: composer dock panel");
		}

		return {
			inject,
			apply,
			dictionaries: { zh, en },
			internals: { usedOf, toneOf }
		};
	}
});
