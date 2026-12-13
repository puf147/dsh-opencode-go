import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

/**
 * Load the plain-JavaScript client module in a VM just far enough to obtain the
 * dictionaries it registers. The component bodies never run, so React can be a
 * stub; this only guards the inline dictionaries against drifting from the
 * locale resources Plugin Manager reads.
 */
function clientDictionaries() {
	const source = readFileSync(new URL("../client.js", import.meta.url), "utf8");
	let definition;
	const sandbox = {
		window: {
			__ModuleLoader__: {
				load(value) {
					definition = value;
				}
			}
		},
		console
	};
	vm.runInNewContext(source, sandbox, { filename: "client.js" });
	assert.equal(definition.id, "@puf147/dsh-opencode-go");
	const module = definition.factory(() => ({ createElement: () => null }));
	return module.dictionaries;
}

test("inline dictionaries match the exported locale resources", () => {
	const dictionaries = clientDictionaries();
	for (const language of ["zh", "en"]) {
		const file = new URL(`../locale/${language}.json`, import.meta.url);
		const resource = JSON.parse(readFileSync(file, "utf8"));
		// The VM object comes from another realm; compare plain JSON shapes.
		const inline = JSON.parse(JSON.stringify(dictionaries[language]));
		assert.deepEqual(inline, resource, `${language}.json and client.js diverge`);
	}
});

test("every UI dictionary value is a string and meta carries titles", () => {
	for (const [language, dictionary] of Object.entries(clientDictionaries())) {
		for (const [key, value] of Object.entries(dictionary)) {
			if (key === "meta") {
				assert.equal(typeof value.title, "string", `${language}.meta.title`);
				assert.equal(typeof value.description, "string", `${language}.meta.description`);
				continue;
			}
			assert.equal(typeof value, "string", `${language}.${key}`);
		}
	}
});
