// The plugin's server facet: serves `Readings`, to owners only (this machine's load, its user's plans and SSH hosts).

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { cpus, homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { pluginFile } from "@earendil-works/chord/plugins";
import {
	type Context,
	defineFacet,
	type InterfaceRef,
	idOf,
	PI_WORKSPACE,
	type ThingListRow,
	ThingsList,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { builtInKindOf, ModelProvider, type RequestAuth } from "@earendil-works/pi-roam/v1/providers";
import { admitOwner, ServerRuntime, thingAs } from "@earendil-works/pi-roam/v1/server";
import { Readings } from "./contract.ts";
import { type BuiltInProviderType, usageCredentialsOf } from "./credentials.ts";
import { MACHINE_SCRIPT } from "./machine-script.ts";
import { machineLoadOf, machinesOf, usageOf } from "./readings.ts";

/** The machines the footer offers: this one, then the hosts the file names. Never in the repository. */
const CONFIG = join(homedir(), ".config/pi/status-bar.json");
/** Bundled usage script. It caches its answers and asks the providers again only past `--max-age`. */
const USAGE_SCRIPT = pluginFile("usage.py");
const USAGE_MAX_AGE_SECONDS = 300;

export default defineFacet((host) => {
	host.serve(
		Readings,
		(_params, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const asProvider = thingAs(self, ModelProvider);
			const authorizeProvider = async (
				providerType: BuiltInProviderType,
				ctx: Context,
			): Promise<RequestAuth | undefined> => {
				const Kind = builtInKindOf(providerType);
				if (Kind === undefined) return undefined;
				return runtime.value.host.root(async (root) => {
					const things = await root.get(ThingsList, { workspace: PI_WORKSPACE, kind: Kind.name, from: "" });
					let rows: readonly ThingListRow[];
					try {
						const watch = await things.list.watch(root);
						try {
							rows = watch.value.rows;
						} finally {
							await watch.stop();
						}
					} finally {
						things.release();
					}
					for (let i = rows.length - 1; i >= 0; i--) {
						const row = rows[i]!;
						if (row.hidden || !row.available || row.blocked !== null) continue;
						const provider = idOf(ModelProvider, row);
						if (provider === undefined) continue;
						let ref: InterfaceRef<typeof ModelProvider> | undefined;
						try {
							ref = await asProvider({ workspace: PI_WORKSPACE, thing: provider }, root);
							const usable = withTicks(ref, "use");
							if (usable === undefined) continue;
							const authorized = await usable.authorize({}, root);
							if (authorized.auth.apiKey?.trim()) return authorized;
						} catch {
							// Custom-configured providers throw `pi.providers.needs-model`; try any earlier sign-in.
						} finally {
							ref?.release();
						}
					}
					return undefined;
				}, ctx);
			};

			return {
				cpu: () => localCpu(),
				machines: async () => machinesOf(await config()),
				machine: async ({ name }) => {
					const machines = machinesOf(await config());
					if (!machines.includes(name)) {
						throw new Error(`status bar: no machine ${name} in ~/.config/pi/status-bar.json`);
					}
					return machineLoadOf(await machine(name));
				},
				usage: async (ctx) => {
					const credentials = await usageCredentialsOf((providerType) => authorizeProvider(providerType, ctx));
					return usageOf(
						await run(
							"python3",
							["-B", "-I", USAGE_SCRIPT, "--max-age", String(USAGE_MAX_AGE_SECONDS), "--credentials-stdin"],
							60_000,
							JSON.stringify(credentials),
						),
					);
				},
			};
		},
		{ admit: admitOwner },
	);
});

async function config(): Promise<string> {
	try {
		return await readFile(CONFIG, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
		throw error;
	}
}

function machine(name: string): Promise<string> {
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
