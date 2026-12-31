import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PLUGIN_DIR_NAME = "pi-roam-antigravity";

let configuredDataDir: string | undefined;

function expandHome(value: string, home = os.homedir()): string {
	return value === "~" || value.startsWith("~/") ? path.join(home, value.slice(1)) : value;
}

export function defaultDataDir(
	env: NodeJS.ProcessEnv = process.env,
	platform: NodeJS.Platform = process.platform,
): string {
	const home = env.HOME?.trim() || os.homedir();
	if (platform === "darwin") {
		return path.join(home, "Library", "Application Support", PLUGIN_DIR_NAME);
	}
	const xdg = env.XDG_DATA_HOME?.trim();
	const base = xdg ? expandHome(xdg, home) : path.join(home, ".local", "share");
	return path.join(base, PLUGIN_DIR_NAME);
}

export function setDataDir(dir: string | undefined): void {
	const trimmed = dir?.trim();
	configuredDataDir = trimmed ? path.resolve(expandHome(trimmed)) : undefined;
}

export function dataDir(): string {
	if (configuredDataDir) return configuredDataDir;
	const fromEnv = process.env.PI_ROAM_ANTIGRAVITY_DATA_DIR?.trim();
	if (fromEnv) return path.resolve(expandHome(fromEnv));
	return defaultDataDir();
}

export function geminiHome(baseDir?: string): string {
	return path.resolve(baseDir ?? dataDir(), "gemini");
}

// agy writes files (skills/system/…) into the cwd of a session. Sessions that only read
// models, quota or auth use this folder, so they do not write into the user's workspace.
export function utilityCwd(baseDir?: string): string {
	const dir = path.join(baseDir ?? dataDir(), "utility-cwd");
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	return dir;
}

export function sessionStorePath(baseDir?: string): string {
	return path.join(baseDir ?? dataDir(), "sessions.json");
}

export function debugDir(baseDir?: string): string {
	return path.join(baseDir ?? dataDir(), "debug");
}

export function runtimeRoot(env: NodeJS.ProcessEnv = process.env): string {
	const custom = env.PI_ROAM_ANTIGRAVITY_RUNTIME_ROOT?.trim();
	if (custom) return path.resolve(expandHome(custom));
	return path.join(os.homedir(), ".local", "opt", "agy-acp");
}
