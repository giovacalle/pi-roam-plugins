// Which pending Inbox requests need the person's attention, and the words of the banner for one.

import { Question } from "@earendil-works/pi-roam/v1";

/** A pending request as the Inbox lists it: the fields an alert reads. */
export type WaitingRequest = {
	readonly request: string;
	readonly type: string;
	readonly asker?: string | undefined;
	readonly title?: unknown;
	readonly description?: string | undefined;
	readonly input?: unknown;
	readonly workspace?: string | undefined;
	readonly conversation?: { readonly session: string } | undefined;
};

export type Alert = {
	/** The request it is about, so the Inbox's next read tells nobody twice. */
	readonly request: string;
	readonly title: string;
	/** The request summary on one line, cut when long. */
	readonly body: string;
};

export type InboxState = {
	readonly seeded: boolean;
	readonly seen: Set<string>;
};

const FALLBACK_TITLE = "Needs you";
const FALLBACK_BODY = "A session needs your input";
/** How much of a request summary the banner shows. */
const BODY_MAX = 160;
const AGENT_SUFFIX = "'s agent";
const GENERIC_ASKERS: ReadonlySet<string> = new Set(["Agent", "Plugin"]);

/** The banner title for a pending request: `<session or asker> · Needs you`, else `"Needs you"`. */
export function titleOf(request: WaitingRequest): string {
	const raw = (request.asker ?? "").trim();
	const stripped = raw.endsWith(AGENT_SUFFIX) ? raw.slice(0, -AGENT_SUFFIX.length).trim() : raw;
	if (stripped === "" || GENERIC_ASKERS.has(stripped)) return FALLBACK_TITLE;
	return `${stripped} · ${FALLBACK_TITLE}`;
}

/** The request's summary on one line, cut at `BODY_MAX`: description, else Question text, else title, else fallback. */
export function bodyOf(request: WaitingRequest): string {
	const rawDescription = clean(request.description);
	const description = rawDescription !== "" && rawDescription !== request.type ? rawDescription : "";
	const question = questionFromInput(request.input);
	const title = typeof request.title === "string" ? clean(request.title) : "";
	const text = description || question || title || FALLBACK_BODY;
	return text.length <= BODY_MAX ? text : `${text.slice(0, BODY_MAX - 1).trimEnd()}…`;
}

/** The alert for every pending request not yet in `seen`, in the Inbox's order. */
export function alertsOf(requests: readonly WaitingRequest[], seen: ReadonlySet<string>): Alert[] {
	const alerts: Alert[] = [];
	for (const request of requests) {
		if (seen.has(request.request)) continue;
		alerts.push({ request: request.request, title: titleOf(request), body: bodyOf(request) });
	}
	return alerts;
}

/**
 * The session ids currently holding an actionable Inbox request: every request with a `conversation`, plus legacy
 * `Question` rows whose `workspace` is the session. Non-session workspace requests are omitted.
 */
export function waitingSessionsOf(requests: readonly WaitingRequest[]): ReadonlySet<string> {
	const sessions = new Set<string>();
	for (const request of requests) {
		const session = request.conversation?.session ?? (request.type === Question.name ? request.workspace : undefined);
		if (session !== undefined && session !== "") sessions.add(session);
	}
	return sessions;
}

/**
 * Reconciles a fresh Inbox snapshot against `state`: prunes resolved ids, seeds silently on the first read (avoiding
 * reload storms), and records requests seen while focused so leaving the window never alerts retroactively.
 */
export function reconcileInbox(
	requests: readonly WaitingRequest[],
	state: InboxState,
	quiet: boolean,
): { readonly seeded: boolean; readonly alerts: Alert[] } {
	const pending = new Set(requests.map((row) => row.request));
	for (const id of state.seen) if (!pending.has(id)) state.seen.delete(id);
	if (!state.seeded || quiet) {
		for (const id of pending) state.seen.add(id);
		return { seeded: true, alerts: [] };
	}
	return { seeded: true, alerts: alertsOf(requests, state.seen) };
}

function questionFromInput(input: unknown): string {
	const question = typeof input === "object" && input !== null && "question" in input ? input.question : undefined;
	return typeof question === "string" ? clean(question) : "";
}

function clean(value: string | undefined): string {
	return (value ?? "").replace(/\s+/g, " ").trim();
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
