import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, normalizeConfig } from "../lib/config.js";

test("defaults match the built-in opencode-go route", () => {
	assert.deepEqual(normalizeConfig({}), {
		baseURL: DEFAULTS.baseURL,
		apiKeyEnv: DEFAULTS.apiKeyEnv,
		refreshSeconds: DEFAULTS.refreshSeconds,
		timeoutMs: DEFAULTS.timeoutMs
	});
});

test("trims a trailing slash and clamps the refresh interval", () => {
	const config = normalizeConfig({
		baseURL: "https://relay.example/v1/",
		apiKeyEnv: "MY_KEY",
		refreshSeconds: 1,
		timeoutMs: 999999
	});
	assert.equal(config.baseURL, "https://relay.example/v1");
	assert.equal(config.apiKeyEnv, "MY_KEY");
	assert.equal(config.refreshSeconds, 15);
	assert.equal(config.timeoutMs, 120000);
});

test("rejects a malformed base URL and credential ref", () => {
	assert.throws(() => normalizeConfig({ baseURL: "opencode.ai/zen/go" }), /https?:\/\//);
	assert.throws(() => normalizeConfig({ apiKeyEnv: "not a ref" }), /environment-variable/);
});

test("numeric strings are coerced and rounded", () => {
	const config = normalizeConfig({ refreshSeconds: "90.4", timeoutMs: "2500" });
	assert.equal(config.refreshSeconds, 90);
	assert.equal(config.timeoutMs, 2500);
});
