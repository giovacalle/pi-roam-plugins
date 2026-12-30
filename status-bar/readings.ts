// The text the programs print, as the contract's values.

import type { MachineLoad, PlanWindow, ProviderUsage } from "./contract.ts";

/** The machines of the footer, from the config's JSON: this one first, then what `machines` names, once each. */
export function machinesOf(config: string): string[] {
	let parsed: unknown = {};
	if (config.trim() !== "") {
		try {
			parsed = JSON.parse(config);
		} catch {
			throw new Error("status bar: ~/.config/pi/status-bar.json is not valid JSON");
		}
	}
	const named = typeof parsed === "object" && parsed !== null && "machines" in parsed ? parsed.machines : undefined;
	const machines = ["local"];
	if (Array.isArray(named)) {
		for (const name of named) {
			if (typeof name === "string" && name !== "" && !machines.includes(name)) machines.push(name);
		}
	}
	return machines;
}

/** The `key=value` lines of `machine.ts`'s script. */
export function machineLoadOf(printed: string): MachineLoad {
	const values = new Map(
		printed.split("\n").flatMap((line) => {
			const at = line.indexOf("=");
			return at === -1 ? [] : [[line.slice(0, at), line.slice(at + 1).trim()] as const];
		}),
	);
	const number = (key: string) => {
		const value = Number(values.get(key) || Number.NaN);
		if (!Number.isFinite(value)) throw new Error(`status bar: no ${key} in the machine's answer`);
		return value;
	};
	return {
		host: values.get("host") ?? "",
		cores: number("ncpu"),
		cpu: Math.min(100, Math.max(0, number("cpu"))),
		memoryUsed: number("memused"),
		memoryTotal: number("memtotal"),
		load: values.get("load") ?? "",
		uptimeSeconds: number("up"),
	};
}

/** The JSON of `usage.py`: `{ providers: { <id>: { at, windows, note, error } } }`. */
export function usageOf(printed: string): ProviderUsage[] {
	const { providers } = JSON.parse(printed) as { readonly providers?: Record<string, RawProvider> };
	if (providers === undefined) throw new Error("status bar: no providers in the usage script's answer");
	return Object.entries(providers).map(([id, { windows, note, at, error }]) => ({
		id,
		windows: (windows ?? []).map(windowOf),
		...(note ? { note } : {}),
		...(at ? { at } : {}),
		...(error ? { error: String(error) } : {}),
	}));
}

type RawWindow = {
	readonly name: string;
	readonly group?: string;
	readonly used?: number;
	readonly estimated?: boolean;
	readonly resetsAt?: number;
};
type RawProvider = {
	readonly windows?: readonly RawWindow[] | null;
	readonly note?: string | null;
	readonly at?: number | null;
	readonly error?: unknown;
};

function windowOf({ name, group, used, estimated, resetsAt }: RawWindow): PlanWindow {
	return {
		name,
		used: used ?? 0,
		estimated: estimated === true,
		...(group ? { group } : {}),
		...(resetsAt ? { resetsAt } : {}),
	};
}
