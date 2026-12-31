// Offline isolation for every test: a temp data folder, a fake agy, and no way to reach the home folder or the network.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AntigravityAcpConnection } from "../core/acp/connection.ts";
import { setSupervisorScript } from "../core/acp/process.ts";
import { setBundledRuntimeManifestPath } from "../core/acp/runtime-manifest.ts";
import type { AntigravityConnectionFactory } from "../core/operations.ts";
import { setDataDir } from "../core/paths.ts";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const FAKE_AGENT = fileURLToPath(new URL("./fake-agent.mjs", import.meta.url));

// Set on a developer's machine, any of these would change what a test sees.
const CLEARED = [
	"GEMINI_API_KEY",
	"GEMINI_HOME",
	"AGY_ACP_CLI",
	"AGY_ACP_FORCE_FILE_STORAGE",
	"PI_ANTIGRAVITY_ACP_OAUTH_MODE",
	"PI_ANTIGRAVITY_MAX_BINDINGS",
	"PI_ANTIGRAVITY_BINDING_IDLE_MS",
	"PI_ROAM_ANTIGRAVITY_DATA_DIR",
];

export interface Sandbox {
	readonly dir: string;
	readonly dataDir: string;
	readonly logFile: string;
	/** Every request the fake agents received, oldest first. */
	log(): Array<Record<string, unknown> & { method: string }>;
	/** Sets a variable until `dispose`. */
	env(name: string, value: string | undefined): void;
	/** Makes `AGY_ACP_BIN` run the fake agent with this scenario. */
	useScenario(scenario: string): void;
	dispose(): void;
}

export function sandbox(scenario = "default"): Sandbox {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-roam-antigravity-test-")));
	const dataDir = path.join(dir, "data");
	const logFile = path.join(dir, "agent.log");
	const bin = path.join(dir, "fake-agy");
	const saved = new Map<string, string | undefined>();
	const env = (name: string, value: string | undefined) => {
		if (!saved.has(name)) saved.set(name, process.env[name]);
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	};
	const useScenario = (next: string) =>
		fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_AGENT}" "${next}" "$@"\n`, { mode: 0o755 });

	for (const name of CLEARED) env(name, undefined);
	useScenario(scenario);
	env("AGY_ACP_BIN", bin);
	env("PI_ROAM_ANTIGRAVITY_RUNTIME_ROOT", path.join(dir, "runtime-root"));
	env("FAKE_AGENT_LOG_FILE", logFile);
	setDataDir(dataDir);
	setSupervisorScript(path.join(ROOT, "supervisor.mjs"));
	setBundledRuntimeManifestPath(path.join(ROOT, "runtime-manifest.json"));

	return {
		dir,
		dataDir,
		logFile,
		log: () =>
			fs.existsSync(logFile)
				? fs
						.readFileSync(logFile, "utf8")
						.trim()
						.split("\n")
						.map((line) => JSON.parse(line))
				: [],
		env,
		useScenario,
		dispose() {
			for (const [name, value] of saved) {
				if (value === undefined) delete process.env[name];
				else process.env[name] = value;
			}
			setDataDir(undefined);
			setSupervisorScript(undefined);
			setBundledRuntimeManifestPath(undefined);
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		},
	};
}

/** Connections that run the fake agent directly, without the runtime lookup. */
export function fakeConnections(scenario = "default"): AntigravityConnectionFactory {
	return (options) =>
		new AntigravityAcpConnection({ ...options, command: process.execPath, args: [FAKE_AGENT, scenario] });
}

/** Matches an error whose message contains `text`. */
export function containing(text: string): RegExp {
	return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "u");
}

export function processAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

export async function until(check: () => boolean, what: string, timeoutMs = 10_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!check()) {
		if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}
