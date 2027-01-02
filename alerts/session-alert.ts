// Session status transitions that deserve a banner when the person is away: Done (finished a turn) and Failed.

/** A live session row from the Sessions selection: the fields an alert reads. */
export type SessionRowLike = {
	readonly row: string;
	readonly name: string;
	readonly attention: string;
	readonly summary?: Readonly<Record<string, unknown>> | null | undefined;
};

export type SessionState = "working" | "failed" | "stopped" | "idle";

export type SessionSnapshot = {
	readonly state: SessionState;
	readonly answeredAt: number;
};

export type SessionAlert = {
	readonly session: string;
	readonly kind: "done" | "failed";
	readonly title: string;
	readonly body: string;
};

const FALLBACK_SESSION_NAME = "Pi Roam";

/** Distills a session row into the state and latest answer timestamp needed to detect transitions. */
export function snapshotOf(row: SessionRowLike): SessionSnapshot {
	const run = typeof row.summary?.run === "string" ? row.summary.run : undefined;
	const answeredAt = typeof row.summary?.answeredAt === "number" ? row.summary.answeredAt : 0;
	const state: SessionState =
		row.attention === "failed"
			? "failed"
			: row.attention === "working"
				? "working"
				: run === "stopped"
					? "stopped"
					: "idle";
	return { state, answeredAt };
}

/**
 * Compares live sessions against the previous snapshot (`prev`): the first call (`prev === undefined`) only seeds the
 * baseline; later calls emit `Failed` on entering `failed` and `Done` when a working session settles to `idle` (or a
 * known idle session's `answeredAt` rises) without a pending Inbox request for that session.
 */
export function sessionAlertsOf(
	rows: readonly SessionRowLike[],
	prev: ReadonlyMap<string, SessionSnapshot> | undefined,
	waiting: ReadonlySet<string>,
): { readonly next: Map<string, SessionSnapshot>; readonly alerts: SessionAlert[] } {
	const next = new Map<string, SessionSnapshot>(prev);
	const alerts: SessionAlert[] = [];
	for (const row of rows) {
		const now = snapshotOf(row);
		next.set(row.row, now);
		if (prev === undefined) continue;
		const was = prev.get(row.row);
		if (now.state === "failed" && was?.state !== "failed") {
			alerts.push({ session: row.row, kind: "failed", title: titleOf(row.name), body: "Failed" });
			continue;
		}
		if (
			now.state === "idle" &&
			was !== undefined &&
			(was.state === "working" || now.answeredAt > was.answeredAt) &&
			!waiting.has(row.row)
		) {
			alerts.push({ session: row.row, kind: "done", title: titleOf(row.name), body: "Done" });
		}
	}
	return { next, alerts };
}

function titleOf(name: string): string {
	const trimmed = name.trim();
	return trimmed === "" ? FALLBACK_SESSION_NAME : trimmed;
}
