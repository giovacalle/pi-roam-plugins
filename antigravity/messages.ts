// The Antigravity plugin's texts people see.

import { formatNumber, formatTime } from "@earendil-works/pi-roam/v1";
import { antigravityPlugin } from "./plugin.ts";

const MOMENT: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };

export const messages = antigravityPlugin.messages({
	en: {
		providerTitle: "Antigravity",
		signInGoogle: "Sign in with Google",
		signInGeminiKey: "Gemini API key",
		signInAgain: "Sign in again",
		finishSignIn: "Finish signing in first.",
		tickOperate: "Operate",
		ownersOnly: "Only an owner can sign in or configure Antigravity.",
		noAttempt: "Finish signing in first.",
		invalidCredential: "The Antigravity credential is invalid. Sign in again.",
		signInAgainRequired: "Antigravity needs signing in again.",
		noModelsDiscovered: "Antigravity did not return any models.",
		// Status line.
		signedInHow: (how: string) => `Signed in · ${how}`,
		methodSubscription: "Google account",
		methodApiKey: "Gemini API key",
		signInNeeded: "Sign in required",
		statusLine: (auth: string, runtime: string) => `${auth} — ${runtime}`,
		// Runtime section.
		runtimeHeading: "Runtime",
		runtimeStatusLabel: "Status",
		runtimeChecking: "Checking runtime",
		runtimeReady: "Ready",
		runtimeMissing: "Not installed",
		runtimeUpdating: "Updating runtime…",
		runtimeFailed: "Runtime failed",
		runtimeVersionLabel: "Version",
		runtimeUpdateAvailableLabel: "Update",
		runtimeUpdateAvailable: "Update available",
		runtimeCheckedLabel: "Last checked",
		checkedAt: (at: number) => formatTime(at, MOMENT),
		checkRuntime: "Check runtime",
		updateRuntime: "Update runtime",
		// Settings section.
		settingsHeading: "Settings",
		permissionsLabel: "Permissions",
		sharedProcessLabel: "Shared process",
		sharedProcessDescription: "Reuse one Antigravity server process across sessions.",
		maxSessionsLabel: "Max sessions per process",
		contextWindowLabel: "Context window",
		contextWindowDescription: (min: number, max: number) =>
			`Tokens (${formatNumber(min)}–${formatNumber(max)}). Press Enter to apply.`,
		contextWindowInvalid: (min: number, max: number) =>
			`Enter a whole number between ${formatNumber(min)} and ${formatNumber(max)}.`,
		// Usage / Quota section.
		quotaHeading: "Usage",
		quotaStatusLabel: "Status",
		quotaLoading: "Checking usage…",
		quotaNotLoaded: "Usage has not been checked yet.",
		quotaRemaining: (percent: number) => `${percent}% remaining`,
		quotaBucketLabel: (group: string, window: string) => (window ? `${group} (${window})` : group),
		quotaResetsAt: (at: number) => `Resets ${formatTime(at, MOMENT)}`,
		quotaResetsRaw: (raw: string) => `Resets ${raw}`,
		quotaRefreshedLabel: "Refreshed at",
		refreshedAt: (at: number) => formatTime(at, MOMENT),
		refreshQuota: "Refresh usage",
	},
});
