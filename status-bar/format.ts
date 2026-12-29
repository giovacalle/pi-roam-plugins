// The footer's words and levels, after Herdr's `pilot-usage`.

import type { PlanWindow, ProviderUsage } from "./contract.ts";

export type Level = "normal" | "warn" | "high";

/** How close to full `part` (0 to 1) is. */
export function levelOf(part: number): Level {
	return part >= 0.85 ? "high" : part >= 0.6 ? "warn" : "normal";
}

export const percent = (window: PlanWindow) => (window.estimated ? "~0%" : `${Math.round(100 * window.used)}%`);

/** A span as its two largest units: `2d5h`, `3h07m`, `12m`. */
export function span(ms: number): string {
	const minutes = Math.max(0, Math.round(ms / 60_000));
	const days = Math.floor(minutes / 1440);
	const hours = Math.floor((minutes % 1440) / 60);
	if (days > 0) return `${days}d${hours}h`;
	return hours > 0 ? `${hours}h${String(minutes % 60).padStart(2, "0")}m` : `${minutes}m`;
}

export function gigabytes(bytes: number): string {
	const value = bytes / 2 ** 30;
	return value.toFixed(value < 10 ? 1 : 0);
}

/** The windows the footer has room for: the five hours and the week, else the first. */
export function shortWindows(windows: readonly PlanWindow[], group?: string): readonly PlanWindow[] {
	const own = group === undefined ? windows : windows.filter((window) => window.group === group);
	const pair = ["5h", "7d"].flatMap((name) => own.find((window) => window.name === name) ?? []);
	return pair.length > 0 ? pair : own.slice(0, 1);
}

/** What a prepaid provider has left, the part of its note that says so: `$30.55 left`. */
export function creditLeft({ note }: ProviderUsage): string | undefined {
	return note
		?.split("·")
		.map((part) => part.trim())
		.find((part) => /\bleft\b/.test(part));
}
