// The Antigravity provider thing contract.

import {
	arr,
	bool,
	EpochMs,
	editor,
	int,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ModelProvider, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { MAX_CONTEXT_WINDOW, MAX_OUTPUT_TOKENS } from "./core/models.ts";
import { messages } from "./messages.ts";
import { antigravityPlugin } from "./plugin.ts";

export { ProviderId };

export const RuntimeStatus = obj({
	state: oneOf("checking", "ready", "missing", "updating", "failed"),
	version: str(),
	updateAvailable: bool(),
	detail: str(),
	checkedAt: EpochMs,
});
export type RuntimeStatus = Static<typeof RuntimeStatus>;

export const QuotaBucket = obj({
	window: str(),
	remainingFraction: num(),
	resetTime: opt(str()),
});
export type QuotaBucket = Static<typeof QuotaBucket>;

export const QuotaGroup = obj({
	displayName: str(),
	buckets: arr(QuotaBucket),
});
export type QuotaGroup = Static<typeof QuotaGroup>;

export const QuotaSnapshot = obj({
	at: EpochMs,
	groups: arr(QuotaGroup),
});
export type QuotaSnapshot = Static<typeof QuotaSnapshot>;

export const QuotaState = obj({
	state: oneOf("idle", "loading", "ready", "error"),
	snapshot: union([nul(), QuotaSnapshot]),
	error: str(),
	at: EpochMs,
});
export type QuotaState = Static<typeof QuotaState>;

export const SettingsInfo = obj({
	permissions: str(),
	sharedProcess: bool(),
	maxSessionsPerProcess: int(),
	contextWindow: int(),
});
export type SettingsInfo = Static<typeof SettingsInfo>;

export const SettingsUpdate = obj({
	contextWindow: opt(int({ min: MAX_OUTPUT_TOKENS + 1, max: MAX_CONTEXT_WINDOW })),
	sharedProcess: opt(bool()),
});
export type SettingsUpdate = Static<typeof SettingsUpdate>;

export const ProviderKind = antigravityPlugin.thing("provider", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	input: obj({ attempt: opt(AttemptId) }),
	state: {
		runtime: RuntimeStatus,
		quota: QuotaState,
		settings: SettingsInfo,
	},
	methods: {
		refreshQuota: method(obj({ force: opt(bool()) }), QuotaState),
		updateRuntime: method(obj({}), RuntimeStatus),
		checkRuntime: method(obj({}), RuntimeStatus),
		updateSettings: method(SettingsUpdate, SettingsInfo),
	},
	ticks: {
		operate: {
			label: messages.message("tickOperate"),
			for: "people",
			gives: ["refreshQuota", "updateRuntime", "checkRuntime", "updateSettings"],
			atLeast: editor,
		},
	},
});
