import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type SessionHistory, type SessionRowLike, sessionAlertsOf } from "../session-alert.ts";

const EMPTY: ReadonlySet<string> = new Set();

function row(
	id: string,
	name: string,
	attention: string,
	summary: Readonly<Record<string, unknown>> = {},
	touchedAt = 1000,
): SessionRowLike {
	return { row: id, name, attention, summary, touchedAt };
}

function history(
	entries: readonly [string, { state: "working" | "failed" | "stopped" | "idle"; answeredAt: number }][],
	seededAt = 1000,
): SessionHistory {
	return { seededAt, snapshots: new Map(entries) };
}

describe("session state transitions as alerts", () => {
	it("seeds on the first snapshot without alerting and records the highest touchedAt", () => {
		const rows = [
			row("s1", "Alpha", "working", { run: "busy", busy: 1, answeredAt: 100 }, 2000),
			row("s2", "Beta", "failed", { run: "failed", busy: 0, answeredAt: 100 }, 1500),
			row("s3", "Gamma", "none", { run: "idle", busy: 0, answeredAt: 200 }, 3000),
		];
		const { next, alerts } = sessionAlertsOf(rows, undefined, EMPTY);
		assert.deepEqual(alerts, []);
		assert.equal(next.seededAt, 3000);
		assert.equal(next.snapshots.get("s1")?.state, "working");
		assert.equal(next.snapshots.get("s2")?.state, "failed");
		assert.equal(next.snapshots.get("s3")?.state, "idle");
	});

	it("alerts Done when a working session becomes idle, and never when stopped", () => {
		const prev = history([
			["s1", { state: "working", answeredAt: 100 }],
			["s2", { state: "working", answeredAt: 100 }],
		]);
		const { next, alerts } = sessionAlertsOf(
			[
				row("s1", "Fix alerts", "none", { run: "idle", busy: 0, answeredAt: 200 }, 1200),
				row("s2", "Aborted run", "none", { run: "stopped", busy: 0, answeredAt: 100 }, 1000),
			],
			prev,
			EMPTY,
		);
		assert.deepEqual(alerts, [{ session: "s1", kind: "done", title: "Fix alerts", body: "Done" }]);
		assert.equal(next.snapshots.get("s2")?.state, "stopped");
	});

	it("alerts Done when answeredAt rises on an idle session, and not when unchanged", () => {
		const prev = history([
			["s1", { state: "idle", answeredAt: 100 }],
			["s2", { state: "idle", answeredAt: 100 }],
		]);
		const { alerts } = sessionAlertsOf(
			[
				row("s1", "Fast turn", "none", { run: "idle", busy: 0, answeredAt: 250 }, 1200),
				row("s2", "Unchanged", "none", { run: "idle", busy: 0, answeredAt: 100 }, 1000),
			],
			prev,
			EMPTY,
		);
		assert.deepEqual(alerts, [{ session: "s1", kind: "done", title: "Fast turn", body: "Done" }]);
	});

	it("suppresses Done when the session already has a pending Inbox request", () => {
		const prev = history([["s1", { state: "working", answeredAt: 100 }]]);
		const { alerts } = sessionAlertsOf(
			[row("s1", "Asking", "none", { run: "idle", busy: 0, answeredAt: 200 }, 1200)],
			prev,
			new Set(["s1"]),
		);
		assert.deepEqual(alerts, []);
	});

	it("alerts Failed once on entering failed, ignores old failed sessions scrolling in, and alerts brand-new failures", () => {
		const prev = history(
			[
				["s1", { state: "working", answeredAt: 100 }],
				["s2", { state: "failed", answeredAt: 100 }],
			],
			5000,
		);
		const { alerts } = sessionAlertsOf(
			[
				// Existing session fails even if touchedAt did not advance past seededAt.
				row("s1", "Broken", "failed", { run: "failed", reason: "model_error", busy: 0, answeredAt: 100 }, 4000),
				// Already failed on previous read: no duplicate.
				row(
					"s2",
					"Still broken",
					"failed",
					{ run: "failed", reason: "model_error", busy: 0, answeredAt: 100 },
					4500,
				),
				// Brand-new session created after seed fails immediately: touchedAt > seededAt -> alert.
				row("s3", "Brand new fail", "failed", { run: "failed", busy: 0, answeredAt: 0 }, 5100),
				// Old failed session scrolling into the 50-row window: touchedAt <= seededAt -> no stale alert.
				row("s4", "Old fail from row 51", "failed", { run: "failed", busy: 0, answeredAt: 0 }, 2000),
			],
			prev,
			EMPTY,
		);
		assert.deepEqual(alerts, [
			{ session: "s1", kind: "failed", title: "Broken", body: "Failed" },
			{ session: "s3", kind: "failed", title: "Brand new fail", body: "Failed" },
		]);
	});

	it("does not alert Done for a newly seen idle session and falls back to Pi Roam for a blank name", () => {
		const prev = history([["s1", { state: "working", answeredAt: 0 }]]);
		const { alerts } = sessionAlertsOf(
			[
				row("s1", "   ", "none", { run: "idle", busy: 0, answeredAt: 100 }, 1100),
				row("s2", "Scrolled in", "none", { run: "idle", busy: 0, answeredAt: 100 }, 900),
			],
			prev,
			EMPTY,
		);
		assert.deepEqual(alerts, [{ session: "s1", kind: "done", title: "Pi Roam", body: "Done" }]);
	});

	it("keeps prior snapshots for sessions not in the current page", () => {
		const prev = history([["old", { state: "idle", answeredAt: 50 }]], 500);
		const { next } = sessionAlertsOf([row("s1", "Recent", "working", { run: "busy", busy: 1 }, 600)], prev, EMPTY);
		assert.equal(next.seededAt, 500);
		assert.deepEqual(next.snapshots.get("old"), { state: "idle", answeredAt: 50 });
		assert.deepEqual(next.snapshots.get("s1"), { state: "working", answeredAt: 0 });
	});
});
