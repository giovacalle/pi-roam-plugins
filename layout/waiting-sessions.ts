// Which sessions hold a pending Inbox request: the yellow "Needs you" of the rail, after Herdr's blocked agents. Pi
// Roam sets no attention on a session (plugins/sessions/facts.ts), so the rail reads the Inbox instead.

import { type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";

/** A pending request as the Inbox lists it: the fields this reads. */
export type WaitingRequest = {
	readonly type?: string | undefined;
	readonly workspace: WorkspaceId;
	readonly askingSession?: SessionId | undefined;
	readonly conversation?: { readonly session: SessionId } | undefined;
};

/** The sessions of the pending actionable Inbox requests, each once. */
export function waitingSessions(requests: readonly WaitingRequest[]): ReadonlySet<SessionId> {
	return new Set(
		requests.map((request) => request.conversation?.session ?? request.askingSession ?? sessionOf(request.workspace)),
	);
}

/** One page of the Inbox's pending requests. */
export type WaitingPage<Id> = {
	readonly rows: readonly WaitingRequest[];
	readonly next?: Id | undefined;
};

/** Every pending request the Inbox lists, a page after another; undefined when a page could not be read. */
export async function allWaiting<Id>(
	page: (after: Id | undefined) => Promise<WaitingPage<Id> | undefined>,
): Promise<readonly WaitingRequest[] | undefined> {
	const rows: WaitingRequest[] = [];
	let after: Id | undefined;
	for (;;) {
		const reply = await page(after);
		if (reply === undefined) return undefined;
		rows.push(...reply.rows);
		// A cursor that does not move would read the same page forever.
		if (reply.next === undefined || reply.next === after) return rows;
		after = reply.next;
	}
}
