import test from "node:test";
import assert from "node:assert/strict";
import {
	USAGE_PATH,
	WINDOW_ORDER,
	fetchPlanUsage,
	normalizeUsagePayload,
	usageEndpoint
} from "../lib/usage.js";
import { redactSecrets } from "../lib/redact.js";

test("usageEndpoint accepts bases with and without a version segment", () => {
	assert.equal(usageEndpoint("https://opencode.ai/zen/go"), "https://opencode.ai/zen/go/v1" + USAGE_PATH);
	assert.equal(usageEndpoint("https://opencode.ai/zen/go/"), "https://opencode.ai/zen/go/v1" + USAGE_PATH);
	assert.equal(usageEndpoint("https://relay.example/v1"), "https://relay.example/v1" + USAGE_PATH);
});

test("normalizes the documented envelope and derives remaining percentages", () => {
	const payload = {
		usage: {
			rolling: { status: "ok", percent: 1, resetsAt: "2026-12-13T10:00:05.000Z" },
			weekly: { status: "ok", percent: 31, resetsAt: "2026-12-14T00:00:00.000Z" },
			monthly: { status: "ok", percent: 41, resetsAt: "2026-12-23T16:50:07.000Z" }
		}
	};
	const { windows } = normalizeUsagePayload(payload);
	assert.deepEqual(windows.map((window) => window.id), [...WINDOW_ORDER]);
	assert.deepEqual(windows.map((window) => window.usedPercent), [1, 31, 41]);
	assert.deepEqual(windows.map((window) => window.remainingPercent), [99, 69, 59]);
	assert.equal(windows[0].resetsAt, "2026-12-13T10:00:05.000Z");
	assert.equal(windows[0].status, "ok");
});

test("accepts a bare window map and appends unknown windows in payload order", () => {
	const { windows } = normalizeUsagePayload({
		monthly: { percent: 10 },
		rolling: { percent: 0 },
		weekly: { percent: "25.5" },
		daily: { percent: 50, label: "Daily" }
	});
	assert.deepEqual(windows.map((window) => window.id), ["rolling", "weekly", "monthly", "daily"]);
	assert.equal(windows[1].remainingPercent, 74.5);
	assert.equal(windows[3].label, "Daily");
});

test("clamps percentages and parses numeric reset instants", () => {
	const { windows } = normalizeUsagePayload({
		rolling: { percent: 140, resetsAt: 1765620000 },
		weekly: { percent: -3, resetsAt: 0 }
	});
	assert.equal(windows[0].usedPercent, 100);
	assert.equal(windows[0].remainingPercent, 0);
	assert.equal(windows[0].resetsAt, new Date(1765620000 * 1000).toISOString());
	assert.equal(windows[1].usedPercent, 0);
	assert.equal(windows[1].remainingPercent, 100);
	assert.equal(windows[1].resetsAt, null);
});

test("drops windows without a usable percentage instead of drawing 0%", () => {
	const { windows } = normalizeUsagePayload({
		usage: {
			rolling: { percent: null },
			weekly: { percent: 4, status: "ok" },
			monthly: { percent: 22, status: "ok" }
		}
	});
	assert.deepEqual(windows.map((window) => window.id), ["weekly", "monthly"]);
});

test("empty or malformed payloads produce no windows", () => {
	assert.deepEqual(normalizeUsagePayload(null).windows, []);
	assert.deepEqual(normalizeUsagePayload("nope").windows, []);
	assert.deepEqual(normalizeUsagePayload({ usage: [] }).windows, []);
});

test("fetchPlanUsage sends the bearer credential and returns normalized windows", async () => {
	/** @type {{ url?: string, init?: RequestInit }} */
	const seen = {};
	const fetchImpl = async (url, init) => {
		seen.url = String(url);
		seen.init = init;
		return new Response(JSON.stringify({
			usage: {
				rolling: { percent: 2 },
				weekly: { percent: 12 },
				monthly: { percent: 52 }
			}
		}), { status: 200, headers: { "content-type": "application/json" } });
	};
	const result = await fetchPlanUsage({ baseURL: "https://opencode.ai/zen/go", apiKey: "secret", fetchImpl });
	assert.equal(result.ok, true);
	assert.equal(result.windows.length, 3);
	assert.equal(seen.url, "https://opencode.ai/zen/go/v1/usage");
	assert.equal(new Headers(seen.init?.headers).get("authorization"), "Bearer secret");
});

test("fetchPlanUsage maps auth and plan failures", async () => {
	await assert.rejects(
		fetchPlanUsage({ baseURL: "https://x.test", apiKey: "k", fetchImpl: async () => new Response("no", { status: 401 }) }),
		(error) => error.status === 401 && error.kind === "auth"
	);
	await assert.rejects(
		fetchPlanUsage({ baseURL: "https://x.test", apiKey: "k", fetchImpl: async () => new Response("no", { status: 403 }) }),
		(error) => error.status === 403 && error.kind === "entitlement"
	);
});

test("fetchPlanUsage rejects a payload with no usable windows", async () => {
	await assert.rejects(
		fetchPlanUsage({
			baseURL: "https://x.test",
			apiKey: "k",
			fetchImpl: async () => new Response(JSON.stringify({ usage: {} }), { status: 200 })
		}),
		(error) => error.kind === "shape"
	);
});

test("upstream error bodies never echo the credential", async () => {
	const apiKey = "test-credential-1234567890";
	await assert.rejects(
		fetchPlanUsage({
			baseURL: "https://x.test",
			apiKey,
			fetchImpl: async () => new Response(JSON.stringify({
				error: { message: `invalid key ${apiKey}; Authorization: Bearer ${apiKey}` }
			}), { status: 500 })
		}),
		(error) => {
			assert.equal(error.message.includes(apiKey), false);
			assert.equal(error.message.includes("[redacted]"), true);
			return true;
		}
	);
});

test("redactSecrets scrubs exact values and common key shapes", () => {
	const key = "test-credential-1234567890";
	const ocShape = ["oc", "sk", "test", "1234567890abcdef"].join("_");
	const skShape = ["sk", "1234567890abcdef"].join("-");
	const text = `key=${key} ${ocShape} ${skShape} Bearer ${key} apiKey: ${key}`;
	const clean = redactSecrets(text, key);
	assert.equal(clean.includes(key), false);
	assert.equal(clean.includes(ocShape), false);
	assert.equal(clean.includes(skShape), false);
	assert.equal(clean.includes("[redacted]"), true);
});
