// Pure helpers for the Away tab: merging mark-away sessions with legacy natively archived ones, and deciding when a
// mark-away session has new activity and should automatically leave Away.

import type { EpochMs, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { AwayAt } from "./sessions-list.ts";

export type AwayLiveRow = {
	readonly row: WorkspaceId;
	readonly touchedAt: EpochMs;
	readonly marks: Readonly<Record<string, unknown>>;
};

export type LegacyArchivedRow = {
	readonly workspace: WorkspaceId;
	readonly kind: string;
	readonly archivedAt: EpochMs;
};

export type AwayEntry<L extends AwayLiveRow, A extends LegacyArchivedRow> =
	| { readonly kind: "live"; readonly id: WorkspaceId; readonly at: EpochMs; readonly row: L }
	| { readonly kind: "legacy"; readonly id: WorkspaceId; readonly at: EpochMs; readonly row: A };

/**
 * Merges live mark-away sessions and legacy natively archived sessions newest first, preferring the live row when a
 * session briefly appears in both while being converted.
 */
export function mergeAwayRows<L extends AwayLiveRow, A extends LegacyArchivedRow>(
	liveAway: readonly L[],
	legacyArchived: readonly A[],
): readonly AwayEntry<L, A>[] {
	const liveIds = new Set<WorkspaceId>();
	const merged: AwayEntry<L, A>[] = [];
	for (const row of liveAway) {
		liveIds.add(row.row);
		merged.push({ kind: "live", id: row.row, at: row.touchedAt, row });
	}
	for (const row of legacyArchived) {
		if (row.kind !== SessionWorkspace.name || liveIds.has(row.workspace)) continue;
		merged.push({ kind: "legacy", id: row.workspace, at: row.archivedAt, row });
	}
	merged.sort((a, b) => b.at - a.at);
	return merged;
}

/**
 * Whether a mark-away session has new activity and should automatically return to Working / Inbox: once `touchedAt`
 * advances past the `AwayAt` mark stored when it entered Away (a new message or final answer), or if it is running
 * while no `AwayAt` mark was recorded.
 */
export function shouldWakeFromAway(row: Pick<AwayLiveRow, "touchedAt" | "marks">, running: boolean): boolean {
	const awayAt = row.marks[AwayAt.name];
	if (typeof awayAt === "number" && awayAt > 0) return row.touchedAt > awayAt;
	return running;
}
