import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SKIP = new Set([".git", "node_modules", ".pnpm-store", "test"]);

function sourceFiles(directory) {
	const files = [];
	for (const name of readdirSync(directory)) {
		if (SKIP.has(name)) continue;
		const path = join(directory, name);
		const stat = statSync(path);
		if (stat.isDirectory()) files.push(...sourceFiles(path));
		else if (stat.isFile() && !name.endsWith(".tgz")) files.push(path);
	}
	return files;
}

test("shipped source contains no real key-shaped secrets", () => {
	const patterns = [
		/oc_sk_[A-Za-z0-9_-]{8,}/,
		/sk-[A-Za-z0-9]{20,}/,
		/-----BEGIN [A-Z ]*PRIVATE KEY-----/,
		/OPENCODE_GO_API_KEY\s*[:=]\s*["']?[A-Za-z0-9_-]{16,}/
	];
	for (const file of sourceFiles(ROOT)) {
		const text = readFileSync(file, "utf8");
		for (const pattern of patterns) {
			assert.equal(pattern.test(text), false, `${file} matches ${String(pattern)}`);
		}
	}
});

test("the browser half never handles credentials or authorization headers", () => {
	const client = readFileSync(join(ROOT, "client.js"), "utf8");
	assert.equal(/process\.env/.test(client), false);
	assert.equal(/\bauthorization\b/i.test(client), false);
	assert.equal(/\bBearer\s/.test(client), false);
	assert.equal(/oc_sk_/.test(client), false);
});
