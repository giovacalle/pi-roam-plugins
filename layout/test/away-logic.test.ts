// Pure logic for the Away tab: merging mark-away sessions with legacy natively archived ones, and deciding when a
// mark-away session has new activity and should automatically return to Working / Inbox.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EpochMs, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type AwayLiveRow, type LegacyArchivedRow, mergeAwayRows, shouldWakeFromAway } from "../away-logic.ts";
import { AwayAt } from "../sessions-list.ts";

const ws = (id: string) => id as WorkspaceId;
const ms = (n: number) => n as EpochMs;

function liveRow(id: string, touchedAt: number, marks: Record<string, unknown> = {}): AwayLiveRow {
	return { row: ws(id), touchedAt: ms(touchedAt), marks };
}

function legacyRow(id: string, archivedAt: number, kind: string = SessionWorkspace.name): LegacyArchivedRow {
	return { workspace: ws(id), kind, archivedAt: ms(archivedAt) };
}

describe("mergeAwayRows", () => {
	it("merges mark-away sessions and legacy archived sessions ordered newest first", () => {
		const merged = mergeAwayRows(
			[liveRow("live-old", 100), liveRow("live-new", 400)],
			[legacyRow("legacy-mid", 250), legacyRow("not-a-session", 999, "pi.coding.project")],
		);
		assert.deepEqual(
			merged.map((entry) => [entry.kind, entry.id, entry.at]),
			[
				["live", ws("live-new"), ms(400)],
				["legacy", ws("legacy-mid"), ms(250)],
				["live", ws("live-old"), ms(100)],
			],
		);
	});

	it("prefers the live mark-away row when a session briefly appears in both lists", () => {
		const merged = mergeAwayRows([liveRow("same", 500)], [legacyRow("same", 600), legacyRow("other", 300)]);
		assert.deepEqual(
			merged.map((entry) => [entry.kind, entry.id]),
			[
				["live", ws("same")],
				["legacy", ws("other")],
			],
		);
	});
});

describe("shouldWakeFromAway", () => {
	it("wakes when touchedAt advances past AwayAt", () => {
		assert.equal(shouldWakeFromAway(liveRow("s1", 2000, { [AwayAt.name]: 1000 }), false), true);
		assert.equal(shouldWakeFromAway(liveRow("s1", 2000, { [AwayAt.name]: 1000 }), true), true);
	});

	it("stays in Away when touchedAt matches AwayAt, even if archived while running", () => {
		assert.equal(shouldWakeFromAway(liveRow("s1", 1000, { [AwayAt.name]: 1000 }), false), false);
		assert.equal(shouldWakeFromAway(liveRow("s1", 1000, { [AwayAt.name]: 1000 }), true), false);
	});

	it("stays in Away when touchedAt is older than AwayAt (e.g. converted legacy archive)", () => {
		assert.equal(shouldWakeFromAway(liveRow("s1", 900, { [AwayAt.name]: 1500 }), false), false);
	});

	it("falls back to running state when AwayAt is absent or zero", () => {
		assert.equal(shouldWakeFromAway(liveRow("s1", 1000, {}), false), false);
		assert.equal(shouldWakeFromAway(liveRow("s1", 1000, {}), true), true);
		assert.equal(shouldWakeFromAway(liveRow("s1", 1000, { [AwayAt.name]: 0 }), false), false);
		assert.equal(shouldWakeFromAway(liveRow("s1", 1000, { [AwayAt.name]: 0 }), true), true);
	});
});
