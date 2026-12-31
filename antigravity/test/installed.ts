// The plugin as an install has it: its own files and its runtime dependencies, nothing of the development ones. A facet
// built from here fails when a dependency does not bundle, and `pluginFile` works in it. The checkout itself cannot be
// built: the Pi Roam in its `node_modules` counts as a file outside the plugin.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT } from "./helpers.ts";

export interface InstalledPlugin {
	readonly dir: string;
	dispose(): void;
}

export function installedPlugin(): InstalledPlugin {
	const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-roam-antigravity-installed-")));
	const dir = path.join(parent, "antigravity");
	const copy = (name: string) =>
		fs.cpSync(path.join(ROOT, name), path.join(dir, name), {
			recursive: true,
			mode: fs.constants.COPYFILE_FICLONE,
		});

	for (const name of fs.readdirSync(ROOT)) if (name !== "node_modules" && name !== "test") copy(name);
	const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8")) as {
		packages: Record<string, { dev?: boolean; peer?: boolean; devOptional?: boolean; optional?: boolean }>;
	};
	for (const [name, entry] of Object.entries(lock.packages)) {
		if (name === "" || entry.dev || entry.peer || entry.devOptional || entry.optional) continue;
		copy(name);
	}
	return { dir, dispose: () => fs.rmSync(parent, { recursive: true, force: true }) };
}
