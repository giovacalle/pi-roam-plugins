import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const PLUGIN_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("the bundled usage.py script", () => {
	it("passes its Python unit tests", (t) => {
		const result = spawnSync("python3", ["-B", "-I", "test/usage_script_test.py"], {
			cwd: PLUGIN_DIR,
			encoding: "utf8",
			env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
		});
		if (result.error && (result.error as NodeJS.ErrnoException).code === "ENOENT") {
			t.skip("python3 is not on PATH");
			return;
		}
		assert.equal(result.error, undefined, result.error?.message);
		assert.equal(result.status, 0, `python3 exited with ${result.status}\n${result.stdout}\n${result.stderr}`);
	});
});
