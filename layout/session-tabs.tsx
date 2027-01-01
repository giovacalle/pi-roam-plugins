// The rail's Inbox / Working / Away tabs, after Herdr's sidebar: Working holds the sessions running now, Inbox every
// other live one (failed and waiting first), Away the archived ones. Archive and Restore move a session between them.

import {
	type EpochMs,
	type RequestId,
	RequestInbox,
	type SelectionRow,
	type SessionId,
	sessionOf,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ReadAt, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArchiveIcon,
	BoltIcon,
	CallSplitIcon,
	ComputerIcon,
	ConfirmSheet,
	ContextMenu,
	DeleteIcon,
	ErrorLine,
	homePath,
	InboxIcon,
	navigate,
	PageConnection,
	UnarchiveIcon,
	useAction,
	useArchived,
	useHeld,
	useMe,
	useNames,
	usePreHold,
	useRegistry,
	useSelection,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import type { RailModel, RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { markOf, reasonOf, TimeAgo, useFailureWords } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComponentType, type ReactNode, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { type SessionFacts, useSessionFacts } from "./session-facts.ts";
import { type KeptFacts, loadKept, saveSeen } from "./session-memory.ts";
import { RailSessions } from "./sessions-list.ts";
import styles from "./spaces.module.css";
import { allWaiting, waitingSessions } from "./waiting-sessions.ts";

const INFO = ["info"] as const;
const NO_READ = [] as const;
const SCREEN = { screen: CodingApp } as const;
const TAB_KEY = "pi-roam-layout.rail-tab";

const TABS = ["inbox", "working", "away"] as const;
type TabId = (typeof TABS)[number];

const TAB: Readonly<Record<TabId, { label: string; icon: ComponentType; empty: string }>> = {
	inbox: { label: "Inbox", icon: InboxIcon, empty: "Inbox zero" },
	working: { label: "Working", icon: BoltIcon, empty: "Nothing running right now" },
	away: { label: "Away", icon: ArchiveIcon, empty: "Nothing archived" },
};

type SessionRow = SelectionRow<WorkspaceId>;
/** What a card shows of its session: all of it while live, only where it worked once archived. */
type CardFacts = KeptFacts & Pick<SessionFacts, "placed"> & Partial<Pick<SessionFacts, "subagents">>;
/** A session a card asked to delete; `leave` goes off its page where it is open. */
export type Deleting = {
	readonly session: WorkspaceId;
	readonly parent: WorkspaceId;
	readonly name: string;
	readonly leave?: (() => void) | undefined;
};
type Status = "failed" | "needs-you" | "working" | "waiting" | "unread" | "idle";

const STATUS_LABEL: Readonly<Record<Status, string>> = {
	failed: "Failed",
	"needs-you": "Needs you",
	working: "Working",
	waiting: "Waiting",
	unread: "Done",
	idle: "Idle",
};

/** Inbox order: what asks for the person first. */
const URGENCY: readonly Status[] = ["needs-you", "failed", "unread", "idle", "waiting", "working"];

/** The three tabs and the active one's list. */
export function SessionTabs({ model }: { readonly model: RailModel }) {
	const [tab, setTab] = useState(loadTab);
	const live = useSelection(RailSessions, { workspace: model.root, ...SCREEN });
	const archived = useArchived(model.root, SCREEN);
	const waiting = useWaitingSessions();
	// Held here, not by the card: a card goes when its session changes tab, and the confirm must stay.
	const [deleting, setDeleting] = useState<Deleting>();

	const { inbox, working } = useMemo(
		() => splitLive(live.kind === "ready" ? live.rows : [], waiting),
		[live, waiting],
	);
	const away = useMemo(
		() => (archived.kind === "ready" ? archived.rows.filter((row) => row.kind === SessionWorkspace.name) : []),
		[archived],
	);
	// Read again when the archive list changes: the session just archived is in it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `away` says when to read.
	const kept = useMemo(() => (tab === "away" ? loadKept() : {}), [tab, away]);
	const top = inbox[0];
	const urgency = top === undefined ? "idle" : statusOf(top, waiting);
	const tone: Readonly<Record<TabId, Status>> = {
		inbox: urgency,
		working: working.length > 0 ? "working" : "idle",
		away: "idle",
	};
	const count: Readonly<Record<TabId, number>> = {
		inbox: inbox.length,
		working: working.length,
		away: away.length,
	};
	const list = tab === "away" ? archived : live;
	const rows = tab === "working" ? working : inbox;
	const paging = useAction();
	// Its own action: paging for a waiting session must never swallow a press on "Show more".
	const pulling = useAction();
	// A question in a session past the first page of the list: the next page is pulled, so its yellow never waits
	// behind "Show more".
	const missing = useMemo(
		() =>
			live.kind !== "ready"
				? 0
				: [...waiting].filter((session) => !live.rows.some((row) => sessionOf(row.row) === session)).length,
		[live, waiting],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `live` changes as its pages come in: read the count again.
	useEffect(() => {
		if (missing === 0 || live.kind !== "ready" || !live.moreAfter) return;
		void pulling.overlap((ctx) => live.more(ctx));
	}, [missing, live]);

	const pick = (next: TabId) => {
		setTab(next);
		saveTab(next);
	};

	return (
		<section aria-label="Sessions" className={styles.section}>
			<div className={styles.tabs} data-roam-session-tabs="">
				{TABS.map((id) => {
					const { label, icon: Icon } = TAB[id];
					const more =
						(id === "away" ? archived : live).kind === "ready" && hasMore(id === "away" ? archived : live);
					return (
						<button
							aria-pressed={tab === id}
							className={styles.sessionTab}
							data-tab={id}
							data-tone={tone[id]}
							key={id}
							onClick={() => pick(id)}
							type="button"
						>
							<Icon />
							<span className={styles.sessionTabLabel}>{label}</span>
							<span className={styles.sessionTabCount}>
								{count[id]}
								{more ? "+" : ""}
							</span>
						</button>
					);
				})}
			</div>

			{list.kind === "loading" ? (
				<div className={styles.emptyHint}>Loading…</div>
			) : list.kind === "failed" ? (
				<ErrorLine text={list.error} />
			) : list.kind === "unavailable" ? (
				<div className={styles.emptyHint}>Not available</div>
			) : count[tab] === 0 ? (
				<div className={styles.emptyHint}>{TAB[tab].empty}</div>
			) : (
				<ul className={styles.sessionList}>
					{tab === "away"
						? away.map((row) => (
								<AwayItem
									archivedAt={row.archivedAt}
									facts={kept[row.workspace]}
									key={row.workspace}
									name={row.name}
									onDelete={setDeleting}
									parent={row.parent}
									root={model.root}
									session={row.workspace}
								/>
							))
						: rows.map((row) => (
								<LiveItem key={row.row} model={model} onDelete={setDeleting} row={row} waiting={waiting} />
							))}
				</ul>
			)}
			{list.kind === "ready" && list.moreAfter ? (
				<button className={styles.moreBtn} onClick={() => paging.run(list.more)} type="button">
					Show more
				</button>
			) : null}
			{deleting === undefined ? null : (
				<DeleteConfirm
					deleting={deleting}
					onClose={() => setDeleting(undefined)}
					working={working.some((row) => row.row === deleting.session)}
				/>
			)}
		</section>
	);
}

/** The one confirm of a delete: the session goes through its parent's Move. */
export function DeleteConfirm({
	deleting: { session, parent, name, leave },
	working,
	onClose,
}: {
	readonly deleting: Deleting;
	readonly working: boolean;
	readonly onClose: () => void;
}) {
	const place = useWorkspace(parent, NO_READ);
	const move = place.kind === "ready" ? place.held.can.move : undefined;
	if (move === undefined) return null;
	return (
		<ConfirmSheet
			act="Delete"
			onClose={onClose}
			onConfirm={async (ctx) => {
				// Gone first, then left: leaving closes this confirm, which aborts a call still under way.
				await move.removeWorkspace({ workspace: session }, ctx);
				leave?.();
			}}
			text={`${working ? "It is working now, and that work stops. " : ""}The session goes with everything in it. This can't be undone.`}
			title={`Delete ${name}?`}
		/>
	);
}

function LiveItem({
	row,
	model,
	waiting,
	onDelete,
}: {
	readonly row: SessionRow;
	readonly model: RailModel;
	readonly waiting: ReadonlySet<SessionId>;
	readonly onDelete: (deleting: Deleting) => void;
}) {
	const railRow = useMemo(() => railRowOf(row), [row]);
	const selected = model.state.useSelected(railRow);
	const preHold = usePreHold();
	const status = statusOf(row, waiting);
	const reason = status === "failed" ? reasonOf(row) : undefined;
	const why = useFailureWords(reason === undefined ? undefined : { reason }) ?? reason;
	const facts = useSessionFacts(row.row, row.touchedAt);
	const detail = why ?? facts.step;
	const { placed, folder, folderPath, machine, branch, branchRead } = facts;
	useEffect(() => {
		saveSeen(row.row, { placed, folder, folderPath, machine, branch, branchRead });
	}, [row.row, placed, folder, folderPath, machine, branch, branchRead]);

	return (
		<SessionCard
			archive
			leave={() => {
				// Before an archive, after a delete: the main area never stays on "Not available".
				if (selected) navigate(homePath([], CodingApp));
			}}
			detail={detail}
			facts={facts}
			name={row.name}
			onDelete={onDelete}
			parent={row.parent}
			root={model.root}
			session={row.row}
			status={status}
			time={<TimeAgo at={row.touchedAt} className={styles.sessionTime} />}
			word={STATUS_LABEL[status]}
		>
			{(text) => (
				<a
					aria-current={selected ? "page" : undefined}
					className={`${styles.sessionLink} ${selected ? styles.sessionLinkActive : ""}`}
					data-coding-row={row.row}
					data-session-status={status}
					href={model.linkOf(railRow)}
					onPointerDown={(event) => {
						// Ctrl+click is the Mac's right click: it opens the card's menu, not the session.
						if (event.button === 0 && !event.ctrlKey) model.press(railRow, preHold);
					}}
					title={[row.name, detail, facts.folderPath].filter(Boolean).join("\n")}
				>
					{text}
				</a>
			)}
		</SessionCard>
	);
}

function AwayItem({
	session,
	parent,
	root,
	name,
	archivedAt,
	facts,
	onDelete,
}: {
	readonly session: WorkspaceId;
	readonly parent: WorkspaceId;
	readonly root: WorkspaceId;
	readonly name: string;
	readonly archivedAt: EpochMs;
	/** Where it worked when this browser last saw it live; none if it never did. */
	readonly facts: KeptFacts | undefined;
	readonly onDelete: (deleting: Deleting) => void;
}) {
	return (
		<SessionCard
			archive={false}
			facts={facts && { ...facts, placed: true }}
			name={name}
			onDelete={onDelete}
			parent={parent}
			root={root}
			session={session}
			status="idle"
			time={<TimeAgo at={archivedAt} className={styles.sessionTime} />}
			word="Archived"
		>
			{(text) => (
				<div
					className={`${styles.sessionLink} ${styles.sessionAway}`}
					title={[name, facts?.folderPath].filter(Boolean).join("\n")}
				>
					{text}
				</div>
			)}
		</SessionCard>
	);
}

/**
 * One session's card, after Herdr's: always three lines high, so nothing moves between cards. Name and status; project
 * or folder, and time; what it does now (or why it failed), remote machine, git branch and subagents. Its labelled Archive or Restore button takes the
 * time's place on hover. A right click offers the same, and Delete… for a live session too.
 */
export function SessionCard({
	session,
	parent,
	root,
	name,
	status,
	word,
	time,
	facts,
	detail,
	archive,
	leave,
	onDelete,
	children,
}: {
	readonly session: WorkspaceId;
	readonly parent: WorkspaceId;
	readonly root: WorkspaceId;
	readonly name: string;
	readonly status: Status;
	readonly word: string;
	readonly time: ReactNode;
	readonly facts?: CardFacts | undefined;
	readonly detail?: string | undefined;
	readonly archive: boolean;
	readonly leave?: () => void;
	readonly onDelete: (deleting: Deleting) => void;
	readonly children: (text: ReactNode) => ReactNode;
}) {
	const names = useNames();
	const place = useWorkspace(parent, INFO);
	const held = place.kind === "ready" ? place.held : undefined;
	const action = useAction(held);
	const move = held?.can.move;
	const info = held?.data.info;
	const placeName = parent === root || info === undefined ? undefined : names.place(info.kind, info.name);
	const label = archive ? "Archive" : "Restore";
	const asked = useRef(false);
	const askDelete = () => {
		asked.current = true;
		onDelete({ session, parent, name, leave });
	};

	const moveSession = () => {
		if (move === undefined) return;
		action.run((ctx) => {
			leave?.();
			return move.archiveWorkspace({ workspace: session, archived: archive }, ctx);
		});
	};

	const card = (
		<>
			{children(
				<>
					<span className={styles.sessionLine}>
						<span className={styles.sessionText}>{name}</span>
						<span className={styles.sessionStatus} data-status={status}>
							<span aria-hidden="true" className={styles.statusDot} data-status={status} />
							{word}
						</span>
					</span>
					<span className={styles.sessionMeta}>
						<span className={styles.sessionPlace}>
							{placeName ?? facts?.folder ?? (facts?.placed ? "No project" : "")}
						</span>
						{time}
					</span>
					<SessionExtras detail={detail} facts={facts} status={status} />
				</>,
			)}
			{move === undefined ? null : (
				<div className={styles.sessionActions}>
					{archive ? null : (
						<button
							aria-label={`Delete ${name}`}
							className={`${styles.sessionMove} ${styles.sessionDelete}`}
							onClick={askDelete}
							title="Delete for good"
							type="button"
						>
							<DeleteIcon />
						</button>
					)}
					<button
						aria-label={`${label} ${name}`}
						className={styles.sessionMove}
						onClick={moveSession}
						title={archive ? "Move this session to Away" : "Bring this session back to Inbox"}
						type="button"
					>
						{archive ? <ArchiveIcon /> : <UnarchiveIcon />}
						{label}
					</button>
				</div>
			)}
			<ErrorLine text={action.error} />
		</>
	);
	if (move === undefined) return <li className={styles.sessionItem}>{card}</li>;

	return (
		<ContextMenu.Root>
			<ContextMenu.Trigger
				onContextMenu={() => {
					asked.current = false;
				}}
				render={<li className={styles.sessionItem} />}
			>
				{card}
			</ContextMenu.Trigger>
			<ContextMenu.Portal>
				<ContextMenu.Positioner>
					{/* Delete… hands the focus to its confirm; only a menu closed by key gives it back. */}
					<ContextMenu.Popup finalFocus={(closeType) => !asked.current && closeType === "keyboard"}>
						<ContextMenu.Item icon={archive ? <ArchiveIcon /> : <UnarchiveIcon />} onClick={moveSession}>
							{label}
						</ContextMenu.Item>
						<ContextMenu.Separator />
						<ContextMenu.Item className={styles.menuDanger} icon={<DeleteIcon />} onClick={askDelete}>
							Delete…
						</ContextMenu.Item>
					</ContextMenu.Popup>
				</ContextMenu.Positioner>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	);
}

/** The card's third line: empty, its height kept, when there is nothing to say. */
function SessionExtras({
	facts,
	detail,
	status,
}: {
	readonly facts: CardFacts | undefined;
	readonly detail: string | undefined;
	readonly status: Status;
}) {
	const machine = facts?.machine;
	const { total, running, failed } = facts?.subagents ?? { total: 0, running: 0, failed: 0 };
	return (
		<span className={styles.sessionMeta}>
			{detail ? (
				<span className={styles.sessionDetail} data-status={status}>
					{detail}
				</span>
			) : null}
			{machine ? (
				<span className={styles.sessionFact}>
					<ComputerIcon />
					<span>{machine}</span>
				</span>
			) : null}
			{facts?.branch ? (
				<span className={styles.sessionFact} title={`Branch ${facts.branch}`}>
					<CallSplitIcon />
					<span>{facts.branch}</span>
				</span>
			) : null}
			{total > 0 ? (
				<span className={styles.sessionSubagents}>
					<span
						aria-hidden="true"
						className={styles.statusDot}
						data-status={failed > 0 ? "failed" : running > 0 ? "working" : "idle"}
					/>
					{running > 0 ? `${running}/${total}` : total} {total === 1 ? "subagent" : "subagents"}
				</span>
			) : null}
		</span>
	);
}

function hasMore(list: { readonly kind: string; readonly moreAfter?: boolean }): boolean {
	return list.moreAfter === true;
}

const NONE_WAITING: ReadonlySet<SessionId> = new Set();

/** The sessions holding an unanswered `ask_user` question: the Inbox's pending Questions, read again as it moves. */
function useWaitingSessions(): ReadonlySet<SessionId> {
	const me = useMe();
	const person = me?.kind === "person" ? me.person : undefined;
	const inbox = useHeld(RequestInbox, person === undefined ? undefined : {}, ["revision"]);
	const held = inbox.kind === "ready" ? inbox.held : undefined;
	const revision = held?.data.revision;
	const connection = useRegistry(PageConnection);
	const connected = connection === undefined || connection === "connected";
	const read = useAction(held).overlap;
	const [waiting, setWaiting] = useState<ReadonlySet<SessionId>>(NONE_WAITING);
	const generation = useRef(0);
	const look = useEffectEvent(async () => {
		if (held === undefined || !connected) return;
		const mine = ++generation.current;
		const rows = await allWaiting<RequestId>((after) =>
			read((ctx) => held.plain.actionablePage({ limit: 50, ...(after === undefined ? {} : { after }) }, ctx)).then(
				(reply) => (reply.kind === "done" ? reply.value : undefined),
			),
		);
		// A newer read supersedes this one: its answer is already the page's state.
		if (rows === undefined || mine !== generation.current) return;
		setWaiting(waitingSessions(rows));
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: the Inbox's revision says it moved: read again.
	useEffect(() => {
		void look();
	}, [held, revision, connected]);
	return waiting;
}

function splitLive(rows: readonly SessionRow[], waiting: ReadonlySet<SessionId>) {
	const working = rows.filter((row) => isRunning(row, waiting));
	const inbox = rows
		.filter((row) => !isRunning(row, waiting))
		.sort((a, b) => URGENCY.indexOf(statusOf(a, waiting)) - URGENCY.indexOf(statusOf(b, waiting)));
	return { inbox, working };
}

function isRunning(row: SessionRow, waiting: ReadonlySet<SessionId>): boolean {
	const status = statusOf(row, waiting);
	return status === "working" || status === "waiting";
}

function statusOf(row: SessionRow, waiting: ReadonlySet<SessionId>): Status {
	if (row.attention === "needs-you" || waiting.has(sessionOf(row.row))) return "needs-you";
	const mark = markOf(row);
	if (mark === "failed") return mark;
	// The main conversation rests while its subagents still work: Herdr's "Waiting".
	const { run, busy, answeredAt } = row.summary ?? {};
	if (run !== "busy" && typeof busy === "number" && busy > 0) return "waiting";
	// `markOf` never says unread for a session with no read mark: one whose first answer came while the person was away.
	if (mark === "idle" && row.marks[ReadAt.name] === undefined && typeof answeredAt === "number" && answeredAt > 0) {
		return "unread";
	}
	return mark;
}

/** The rail row the model links, selects and pre-holds by (a Selection names only the session's parent). */
function railRowOf({ row, kind, name, parent, touchedAt, attention, summary, marks }: SessionRow): RailRow {
	return {
		kind: "workspace",
		workspace: row,
		workspaceKind: kind,
		name,
		path: [parent, row],
		presence: { kind: "present", touchedAt, attention, summary, marks },
		access: undefined,
	};
}

function loadTab(): TabId {
	try {
		const saved = localStorage.getItem(TAB_KEY);
		return TABS.find((id) => id === saved) ?? "inbox";
	} catch {
		return "inbox";
	}
}

function saveTab(tab: TabId): void {
	try {
		localStorage.setItem(TAB_KEY, tab);
	} catch {
		// Storage is off: the tab lasts until the page reloads.
	}
}
