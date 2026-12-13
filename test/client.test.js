import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

/** Load the Client module's pure helpers from the plain-JavaScript bundle. */
function clientInternals() {
	const source = readFileSync(new URL("../client.js", import.meta.url), "utf8");
	let definition;
	vm.runInNewContext(source, {
		window: {
			__ModuleLoader__: {
				load(value) {
					definition = value;
				}
			}
		},
		console
	}, { filename: "client.js" });
	const module = definition.factory(() => ({ createElement: () => null }));
	return module.internals;
}

test("the panel reads the used side, falling back from the remaining side", () => {
	const { usedOf } = clientInternals();
	assert.equal(usedOf({ usedPercent: 31, remainingPercent: 69 }), 31);
	assert.equal(usedOf({ remainingPercent: 75 }), 25);
	assert.equal(usedOf({ usedPercent: 0 }), 0);
	assert.equal(usedOf({}), null);
	assert.equal(usedOf(null), null);
});

test("tone thresholds are inverted for used quota", () => {
	const { toneOf } = clientInternals();
	assert.equal(toneOf(0), "ok");
	assert.equal(toneOf(49), "ok");
	assert.equal(toneOf(50), "warn");
	assert.equal(toneOf(79), "warn");
	assert.equal(toneOf(80), "error");
	assert.equal(toneOf(100), "error");
	assert.equal(toneOf(null), "idle");
});
