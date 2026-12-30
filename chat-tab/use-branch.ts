// The git branch where a session works, read through its review on the server, so no session's worker wakes. The same
// read as `layout`'s cards (`session-facts.ts` there): plugins share no code.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useState } from "react";

const NO_READ = [] as const;

/**
 * The branch of the repository holding `location`; none outside one, on a detached head or when it can't be read. Read
 * again when `changed` moves.
 */
export function useBranch(session: SessionId, location: Location | undefined, changed: unknown): string | undefined {
	const hold = useHeld(Vcs, location === undefined ? undefined : { session }, NO_READ);
	const review = hold.kind === "ready" ? hold.held.plain : undefined;
	const action = useAction();
	const [read, setRead] = useState<{ readonly key: string; readonly branch: string }>();
	const key = location === undefined ? undefined : `${location.machine}\n${location.folder}`;
	const ask = useEffectEvent(async (asked: string, current: () => boolean) => {
		if (review === undefined || location === undefined) return;
		const answer = await action.overlap((ctx) => review.stack({ at: location }, ctx));
		if (!current() || answer.kind !== "done") return;
		setRead({ key: asked, branch: answer.value.kind === "repository" ? answer.value.stack.branch : "" });
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: `changed` says the session worked since: read again.
	useEffect(() => {
		if (review === undefined || key === undefined) return;
		let current = true;
		void ask(key, () => current);
		return () => {
			current = false;
		};
	}, [review, key, changed]);
	return read !== undefined && read.key === key && read.branch !== "" ? read.branch : undefined;
}
