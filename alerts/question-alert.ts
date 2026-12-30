// Which pending requests are an ask the person has to answer, and the words of the banner for one.

import { Question } from "@earendil-works/pi-roam/v1";

/** A pending request as the Inbox lists it: the fields an alert reads. */
export type WaitingRequest = {
	readonly request: string;
	readonly type: string;
	/** A `Question`'s fields: `{ question, choices? }`. */
	readonly input: unknown;
};

export type Alert = {
	/** The request it is about, so the Inbox's next read tells nobody twice. */
	readonly request: string;
	readonly title: string;
	/** The question on one line, cut when long. */
	readonly body: string;
};

const TITLE = "Waiting for an answer";
const NO_QUESTION = "A session is waiting for your answer";
/** How much of a question the banner shows. */
const BODY_MAX = 160;

/** The alert for every request not yet in `seen`: the Inbox's order, only its questions. */
export function alertsOf(requests: readonly WaitingRequest[], seen: ReadonlySet<string>): Alert[] {
	const alerts: Alert[] = [];
	for (const request of requests) {
		if (seen.has(request.request)) continue;
		const question = questionOf(request);
		if (question === undefined) continue;
		alerts.push({ request: request.request, title: TITLE, body: question === "" ? NO_QUESTION : question });
	}
	return alerts;
}

/** The question inside a `Question` request, on one line and cut at `BODY_MAX`: none for another request type. */
export function questionOf(request: WaitingRequest): string | undefined {
	if (request.type !== Question.name) return undefined;
	const input = request.input;
	const question = typeof input === "object" && input !== null && "question" in input ? input.question : undefined;
	const text = (typeof question === "string" ? question : "").replace(/\s+/g, " ").trim();
	return text.length <= BODY_MAX ? text : `${text.slice(0, BODY_MAX - 1).trimEnd()}…`;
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
