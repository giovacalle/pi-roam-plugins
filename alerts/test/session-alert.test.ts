import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type SessionRowLike, type SessionSnapshot, sessionAlertsOf } from "../session-alert.ts";

const EMPTY: ReadonlySet<string> = new Set();

function row(
	id: string,
	name: string,
	attention: string,
	summary: Readonly<Record<string, unknown>> = {},
): SessionRowLike {
	return { row: id, name, attention, summary };
}

describe("session state transitions as alerts", () => {
	it("seeds on the first snapshot without alerting, even for failed or idle sessions", () => {
		const rows = [
			row("s1", "Alpha", "working", { run: "busy", busy: 1, answeredAt: 100 }),
			row("s2", "Beta", "failed", { run: "failed", busy: 0, answeredAt: 100 }),
			row("s3", "Gamma", "none", { run: "idle", busy: 0, answeredAt: 200 }),
		];
		const { next, alerts } = sessionAlertsOf(rows, undefined, EMPTY);
		assert.deepEqual(alerts, []);
		assert.equal(next.get("s1")?.state, "working");
		assert.equal(next.get("s2")?.state, "failed");
		assert.equal(next.get("s3")?.state, "idle");
	});

	it("alerts Done when a working session becomes idle, and never when stopped", () => {
		const prev = new Map<string, SessionSnapshot>([
			["s1", { state: "working", answeredAt: 100 }],
			["s2", { state: "working", answeredAt: 100 }],
		]);
		const { next, alerts } = sessionAlertsOf(
			[
				row("s1", "Fix alerts", "none", { run: "idle", busy: 0, answeredAt: 200 }),
				row("s2", "Aborted run", "none", { run: "stopped", busy: 0, answeredAt: 100 }),
			],
			prev,
			EMPTY,
		);
		assert.deepEqual(alerts, [{ session: "s1", kind: "done", title: "Fix alerts", body: "Done" }]);
		assert.equal(next.get("s2")?.state, "stopped");
	});

	it("alerts Done when answeredAt rises on an idle session, and not when unchanged", () => {
		const prev = new Map<string, SessionSnapshot>([
			["s1", { state: "idle", answeredAt: 100 }],
			["s2", { state: "idle", answeredAt: 100 }],
		]);
		const { alerts } = sessionAlertsOf(
			[
				row("s1", "Fast turn", "none", { run: "idle", busy: 0, answeredAt: 250 }),
				row("s2", "Unchanged", "none", { run: "idle", busy: 0, answeredAt: 100 }),
			],
			prev,
			EMPTY,
		);
		assert.deepEqual(alerts, [{ session: "s1", kind: "done", title: "Fast turn", body: "Done" }]);
	});

	it("suppresses Done when the session already has a pending Inbox request", () => {
		const prev = new Map<string, SessionSnapshot>([["s1", { state: "working", answeredAt: 100 }]]);
		const { alerts } = sessionAlertsOf(
			[row("s1", "Asking", "none", { run: "idle", busy: 0, answeredAt: 200 })],
			prev,
			new Set(["s1"]),
		);
		assert.deepEqual(alerts, []);
	});

	it("alerts Failed once on entering failed, including for a newly seen session", () => {
		const prev = new Map<string, SessionSnapshot>([
			["s1", { state: "working", answeredAt: 100 }],
			["s2", { state: "failed", answeredAt: 100 }],
		]);
		const { alerts } = sessionAlertsOf(
			[
				row("s1", "Broken", "failed", { run: "failed", reason: "model_error", busy: 0, answeredAt: 100 }),
				row("s2", "Still broken", "failed", { run: "failed", reason: "model_error", busy: 0, answeredAt: 100 }),
				row("s3", "Brand new fail", "failed", { run: "failed", busy: 0, answeredAt: 0 }),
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
		const prev = new Map<string, SessionSnapshot>([["s1", { state: "working", answeredAt: 0 }]]);
		const { alerts } = sessionAlertsOf(
			[
				row("s1", "   ", "none", { run: "idle", busy: 0, answeredAt: 100 }),
				row("s2", "Scrolled in", "none", { run: "idle", busy: 0, answeredAt: 100 }),
			],
			prev,
			EMPTY,
		);
		assert.deepEqual(alerts, [{ session: "s1", kind: "done", title: "Pi Roam", body: "Done" }]);
	});

	it("keeps prior snapshots for sessions not in the current page", () => {
		const prev = new Map<string, SessionSnapshot>([["old", { state: "idle", answeredAt: 50 }]]);
		const { next } = sessionAlertsOf([row("s1", "Recent", "working", { run: "busy", busy: 1 })], prev, EMPTY);
		assert.deepEqual(next.get("old"), { state: "idle", answeredAt: 50 });
		assert.deepEqual(next.get("s1"), { state: "working", answeredAt: 0 });
	});
});
