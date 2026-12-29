// The plugin's server facet: serves `Readings`, to owners only (this machine's load, its user's plans and SSH hosts).

import { execFile } from "node:child_process";
import { cpus, homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { type MachineName, Readings } from "./contract.ts";
import { MACHINE_SCRIPT } from "./machine-script.ts";
import { machineLoadOf, usageOf } from "./readings.ts";

/** Pi's own usage script. It keeps its answers and asks the providers again only past `--max-age`. */
const USAGE_SCRIPT = join(homedir(), ".pi/agent/scripts/usage.py");
const USAGE_MAX_AGE_SECONDS = 300;

export default defineFacet((host) => {
	host.serve(
		Readings,
		() => ({
			cpu: () => localCpu(),
			machine: async ({ name }) => machineLoadOf(await machine(name)),
			usage: async () =>
				usageOf(await run("python3", ["-I", USAGE_SCRIPT, "--max-age", String(USAGE_MAX_AGE_SECONDS)], 60_000)),
		}),
		{ admit: admitOwner },
	);
});

function machine(name: MachineName): Promise<string> {
	if (name === "local") return run("sh", ["-s"], 10_000, MACHINE_SCRIPT);
	const options = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=4"];
	return run("ssh", [...options, "--", name, "sh", "-s"], 15_000, MACHINE_SCRIPT);
}

/** How busy this machine's cores are together, in percent, over half a second. */
async function localCpu(): Promise<number> {
	const before = times();
	await wait(500);
	const after = times();
	const total = after.total - before.total;
	return total > 0 ? 100 * (1 - (after.idle - before.idle) / total) : 0;
}

function times(): { readonly idle: number; readonly total: number } {
	let idle = 0;
	let total = 0;
	for (const { times: core } of cpus()) {
		idle += core.idle;
		total += core.user + core.nice + core.sys + core.idle + core.irq;
	}
	return { idle, total };
}

function run(program: string, args: readonly string[], timeout: number, input = ""): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = execFile(program, args, { timeout, env: { ...process.env, LC_ALL: "C" } }, (error, stdout) =>
			error === null ? resolve(stdout) : reject(error),
		);
		// A program that ends before reading its input breaks the pipe: its exit already says what went wrong.
		child.stdin?.on("error", () => {});
		child.stdin?.end(input);
	});
}
