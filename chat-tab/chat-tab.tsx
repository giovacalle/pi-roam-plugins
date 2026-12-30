// What the chat's tab says in place of "Chat", after Herdr: `folder/name` over `machine - branch`. Drawn by a portal
// into an element of the plugin's own right after the tab's title, never inside the title, whose text React owns. The
// title is hidden by CSS only while the facts are there, so "Chat" stays until the session's name is known.

import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, Location } from "@earendil-works/pi-roam/v1/harness";
import { plugin, useNarrowViewport, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useConversationLocation, useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SideCommandsProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import styles from "./chat-tab.module.css";
import { folderName, titleText, whereText } from "./facts.ts";
import { GitBranchIcon, MachineIcon } from "./icons.tsx";
import { useBranch } from "./use-branch.ts";

export const ChatTabHost = plugin("pi-roam-chat-tab").sidePart<undefined>("host");

const INFO = ["info"] as const;
const AGENT_READ = ["conversations"] as const;

/** The chat's tab in a session's frame: `transcript` is the pane id Pi Roam's coding plugin gives the chat. */
const TITLE = '[data-pane-tab="transcript"] [data-pane-title]';

export function ChatTab({ session, conversation }: SideCommandsProps<undefined>) {
	// A phone shows a strip of its own, with no tabs.
	const narrow = useNarrowViewport();
	return narrow ? null : <WideChatTab conversation={conversation} session={session} />;
}

function WideChatTab({
	session,
	conversation,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const marker = useRef<HTMLSpanElement>(null);
	const slot = useTitleSlot(marker);
	return (
		<>
			<span hidden ref={marker} />
			{slot === undefined ? null : createPortal(<Facts conversation={conversation} session={session} />, slot)}
		</>
	);
}

function Facts({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const workspace = useWorkspace(session, INFO);
	const name = workspace.kind === "ready" ? workspace.held.data.info?.name : undefined;
	const where = useConversationLocation(session, conversation);
	const location = where.kind === "ready" ? (where.chosen ?? undefined) : undefined;
	const folder = folderName(location?.folder);
	const machine = useMachineName(session, location);
	const run = useRunKind(session, conversation);
	const branch = useBranch(session, folder === undefined ? undefined : location, run);
	if (!name) return null;

	const title = titleText(folder, name);
	const place = whereText(machine, branch);
	const tooltip = [title, place, folder === undefined ? undefined : location?.folder].filter(Boolean).join("\n");
	return (
		<span className={styles.facts} title={tooltip}>
			<span className={styles.title}>
				{folder === undefined ? null : <span className={styles.folder}>{folder}/</span>}
				{name}
			</span>
			{place === undefined ? null : (
				<span className={styles.where}>
					{machine ? (
						<>
							<MachineIcon />
							<span>{machine}</span>
						</>
					) : null}
					{machine && branch ? " - " : null}
					{branch ? (
						<>
							<GitBranchIcon />
							<span>{branch}</span>
						</>
					) : null}
				</span>
			)}
		</span>
	);
}

function useMachineName(session: SessionId, location: Location | undefined): string | undefined {
	const machines = useMachines(session);
	if (location === undefined || machines.kind !== "ready") return undefined;
	return machines.rows.find((row) => row.machine === location.machine)?.name;
}

/** Whether the conversation runs, so the branch is read again as a run starts or ends. */
function useRunKind(session: SessionId, conversation: ConversationKey): string | undefined {
	const agent = useSessionAgent(session, AGENT_READ);
	const rows = agent.kind === "ready" ? agent.held.data.conversations.rows : [];
	return rows.find((row) => row.conversation === conversation)?.run.kind;
}

/**
 * The plugin's element after the chat tab's title, in the frame `marker` stands in. The tab is drawn anew when its pane
 * moves to another group, so the frame is watched and the element follows it.
 */
function useTitleSlot(marker: RefObject<HTMLElement | null>): HTMLElement | undefined {
	const [slot, setSlot] = useState<HTMLElement>();
	useLayoutEffect(() => {
		const frame = marker.current?.parentElement;
		if (!frame) return;
		const element = document.createElement("span");
		element.dataset.chatTab = "";
		element.className = styles.slot ?? "";
		const place = () => {
			// The common case while an answer streams: still where it was.
			if (element.isConnected) return;
			frame.querySelector(TITLE)?.after(element);
		};
		place();
		setSlot(element);
		const observer = new MutationObserver(place);
		observer.observe(frame, { childList: true, subtree: true });
		return () => {
			observer.disconnect();
			element.remove();
		};
	}, [marker]);
	return slot;
}
