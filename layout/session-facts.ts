// What a session card shows beyond its list row, after Herdr's cards: folder, git branch, remote machine, current step
// and subagents. All read from the session's agent thing and its review on the server, so no session's worker wakes.

import { type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationInfo } from "@earendil-works/pi-roam/v1/sessions";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import { useAction, useHeld, useThings } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useEffectEvent, useState } from "react";

const AGENT_READ = ["conversations", "main", "subagents"] as const;
const NO_READ = [] as const;

export type SessionFacts = {
	/** The working folder's own name; none for a scratch folder. */
	readonly folder: string | undefined;
	readonly folderPath: string | undefined;
	/** The machine's name when it isn't the one Pi Roam runs on. */
	readonly machine: string | undefined;
	readonly branch: string | undefined;
	/** What the main conversation does now, while it runs. */
	readonly step: string | undefined;
	readonly subagents: { readonly total: number; readonly running: number; readonly failed: number };
};

/** The facts of `workspace`'s session; its branch is read again when `changed` moves. */
export function useSessionFacts(workspace: WorkspaceId, changed: number): SessionFacts {
	const session = sessionOf(workspace);
	const agent = useSessionAgent(session, AGENT_READ);
	const data = agent.kind === "ready" ? agent.held.data : undefined;
	const main = data?.conversations.rows.find((row) => row.conversation === data.main);
	const subagents = data?.subagents.rows ?? [];

	const where = useConversationLocation(session, undefined);
	const location = where.kind === "ready" ? (where.chosen ?? undefined) : undefined;
	const project = location === undefined || isScratch(location.folder) ? undefined : location;

	return {
		folder: project?.folder.split(/[/\\]/).filter(Boolean).at(-1),
		folderPath: project?.folder,
		machine: useRemoteMachine(session, location),
		branch: useBranch(session, project, changed),
		step: main === undefined ? undefined : stepOf(main),
		subagents: {
			total: subagents.length,
			running: subagents.filter((row) => row.run.kind === "busy").length,
			failed: subagents.filter((row) => row.run.kind === "failed").length,
		},
	};
}

function useRemoteMachine(session: SessionId, location: Location | undefined): string | undefined {
	const machines = useMachines(session);
	const devices = useThings(session, { kind: ThisDevice });
	if (location === undefined || machines.kind !== "ready" || devices.kind !== "ready") return undefined;
	if (devices.rows.some((row) => row.thing === location.machine)) return undefined;
	return machines.rows.find((row) => row.machine === location.machine)?.name;
}

/** The branch of the repository holding `location`; none outside one, on a detached head or when it can't be read. */
function useBranch(session: SessionId, location: Location | undefined, changed: number): string | undefined {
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

function stepOf({ run }: ConversationInfo): string | undefined {
	if (run.kind !== "busy") return undefined;
	const step = run.work?.step;
	switch (step?.kind) {
		case "thinking":
			return "Thinking";
		case "compacting":
			return "Compacting";
		case "tools":
			return step.names.length === 0 ? "Running tools" : `Running ${[...new Set(step.names)].join(", ")}`;
		default:
			return undefined;
	}
}

/** Whether `folder` is one Pi Roam made for a session without a folder: its name is an id, nothing to read. */
function isScratch(folder: string): boolean {
	return /[/\\]pi[/\\]scratch[/\\]/i.test(folder);
}
