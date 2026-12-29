// What the footer asks the server: how busy each machine is, and how much of each provider's plan is used. Asked by
// the page while someone looks at it, so nothing runs when no page is open.

import { arr, bool, int, method, num, obj, oneOf, opt, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { statusBarPlugin } from "./plugin.ts";

/** The machines shown: the one Pi Roam runs on, then SSH aliases of its user's `~/.ssh/config`. */
export const MACHINES = ["local", "box-b", "box-a"] as const;
export type MachineName = (typeof MACHINES)[number];

export const MachineLoad = obj({
	host: str(),
	cores: int(),
	/** Percent, over about a second. */
	cpu: num(),
	memoryUsed: num(),
	memoryTotal: num(),
	load: str(),
	uptimeSeconds: num(),
});
export type MachineLoad = Static<typeof MachineLoad>;

export const PlanWindow = obj({
	name: str(),
	group: opt(str()),
	/** Part of the plan used, from 0 to 1. */
	used: num(),
	/** Past its reset since the last reading, so `used` is a guess of zero. */
	estimated: bool(),
	resetsAt: opt(num()),
});
export type PlanWindow = Static<typeof PlanWindow>;

export const ProviderUsage = obj({
	id: str(),
	windows: arr(PlanWindow),
	note: opt(str()),
	/** When it was read; the reading is old where `error` is set too. */
	at: opt(num()),
	error: opt(str()),
});
export type ProviderUsage = Static<typeof ProviderUsage>;

export const Readings = statusBarPlugin.remote("readings", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		cpu: method(undefined, num()),
		machine: method(obj({ name: oneOf(...MACHINES) }), MachineLoad),
		usage: method(undefined, arr(ProviderUsage)),
	},
});
