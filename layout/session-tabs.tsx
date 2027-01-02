// The rail's Inbox / Working / Away tabs, after Herdr's sidebar: Working holds the sessions running now, Inbox every
// other live one (failed and waiting first), Away the archived ones. Archiving sets a per-person Away mark so clicking
// an Away session opens it without restoring first; legacy natively archived sessions convert to mark-away on click.
// When a mark-away session receives a new message, it exits Away automatically.

import {
	type EpochMs,
	MyMarks,
	NO_TIME,
	type RequestId,
	RequestInbox,
	type SelectionRow,
	type SessionId,
	sessionOf,
	type Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions";
import {
	ArchiveIcon,
	BoltIcon,
	CallSplitIcon,
	ComputerIcon,
	ConfirmSheet,
	ContextMenu,
	DeleteIcon,
	ErrorLine,
	type Held,
	homePath,
	InboxIcon,
	navigate,
	PageConnection,
	UnarchiveIcon,
	useAction,
	useArchived,
	useHeld,
	useLinks,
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
import { mergeAwayRows, shouldWakeFromAway } from "./away-logic.ts";
import { type SessionFacts, useSessionFacts } from "./session-facts.ts";
import { type KeptFacts, loadKept, saveSeen } from "./session-memory.ts";
import { Away, AwayAt, AwaySessions, RailSessions } from "./sessions-list.ts";
import styles from "./spaces.module.css";
import { allWaiting, waitingSessions } from "./waiting-sessions.ts";

const INFO = ["info"] as const;
const NO_READ = [] as const;
const SCREEN = { screen: CodingApp } as const;
const TAB_KEY = "pi-roam-layout.rail-tab";
/** Stop auto-pulling pages for waiting sessions past this bound (e.g. a waiting session outside this root). */
const MAX_AUTO_PULL_ROWS = 250;

const TABS = ["inbox", "working", "away"] as const;
type TabId = (typeof TABS)[number];

const TAB: Readonly<Record<TabId, { label: string; icon: ComponentType; empty: string }>> = {
	inbox: { label: "Inbox", icon: InboxIcon, empty: "Inbox zero" },
	working: { label: "Working", icon: BoltIcon, empty: "Nothing running right now" },
	away: { label: "Away", icon: ArchiveIcon, empty: "Nothing archived" },
};

type SessionRow = SelectionRow<WorkspaceId>;
type MoveTick = NonNullable<Held<typeof Workspace, typeof INFO>["can"]["move"]>;
/** What a card shows of its session: all of it while live, only where it worked once natively archived. */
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
const EMPTY_ROWS: readonly SessionRow[] = [];

/** The three tabs and the active one's list. */
export function SessionTabs({ model }: { readonly model: RailModel }) {
	const [tab, setTab] = useState(loadTab);
	const live = useSelection(RailSessions, { workspace: model.root, ...SCREEN });
	const awayLive = useSelection(AwaySessions, { workspace: model.root, ...SCREEN });
	const archived = useArchived(model.root, SCREEN);
	const marksHold = useHeld(MyMarks, {}, NO_READ);
	const marks = marksHold.kind === "ready" ? marksHold.held.plain : undefined;
	const links = useLinks();
	const waiting = useWaitingSessions();
	// Held here, not by the card: a card goes when its session changes tab, and the confirm must stay.
	const [deleting, setDeleting] = useState<Deleting>();
	const [openingLegacy, setOpeningLegacy] = useState<ReadonlySet<WorkspaceId>>(() => new Set());
	const convertingRef = useRef(new Set<WorkspaceId>());
	const wokenRef = useRef(new Map<WorkspaceId, EpochMs>());

	const awayRows = awayLive.kind === "ready" ? awayLive.rows : EMPTY_ROWS;
	const { inbox, working } = useMemo(
		() => splitLive(live.kind === "ready" ? live.rows : EMPTY_ROWS, waiting),
		[live, waiting],
	);
	const awayItems = useMemo(
		() => mergeAwayRows(awayRows, archived.kind === "ready" ? archived.rows : []),
		[awayRows, archived],
	);
	const hasLegacyAway = useMemo(() => awayItems.some((item) => item.kind === "legacy"), [awayItems]);
	// Read again when the legacy archive list changes: a natively archived session's last live facts live here.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `awayItems` says when to read.
	const kept = useMemo(() => (tab === "away" && hasLegacyAway ? loadKept() : {}), [tab, hasLegacyAway, awayItems]);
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
		away: awayItems.length,
	};
	const rows = tab === "working" ? working : inbox;
	const paging = useAction();
	// Its own action: paging for a waiting session must never swallow a press on "Show more".
	const pulling = useAction();
	// Owned here, not by a card: moving a card unmounts it, which would abort the follow-up mark write or open.
	const awayAction = useAction();
	// Separate from user actions so automatic wake never cancels an explicit Archive, Restore or Open.
	const wakeAction = useAction();

	const wakeSession = useEffectEvent((session: WorkspaceId) => {
		if (marks === undefined) return;
		void wakeAction.overlap(async (ctx) => {
			await marks.set({ workspace: session, row: session, mark: AwayAt.name, value: NO_TIME }, ctx);
			await marks.set({ workspace: session, row: session, mark: Away.name, value: false }, ctx);
		});
	});

	// A mark-away session that received a new message exits Away automatically.
	useEffect(() => {
		const currentIds = new Set(awayRows.map((row) => row.row));
		for (const id of wokenRef.current.keys()) {
			if (!currentIds.has(id)) wokenRef.current.delete(id);
		}
		if (marks === undefined) return;
		for (const row of awayRows) {
			if (!shouldWakeFromAway(row, isRunning(row, waiting))) continue;
			if (wokenRef.current.get(row.row) === row.touchedAt) continue;
			wokenRef.current.set(row.row, row.touchedAt);
			wakeSession(row.row);
		}
	}, [awayRows, waiting, marks]);

	// A question in a session past the first page of the list: the next page is pulled, so its yellow never waits
	// behind "Show more". Exclude sessions already known to sit in Away.
	const missing = useMemo(
		() =>
			live.kind !== "ready"
				? 0
				: [...waiting].filter(
						(session) =>
							!live.rows.some((row) => sessionOf(row.row) === session) &&
							!awayRows.some((row) => sessionOf(row.row) === session),
					).length,
		[live, awayRows, waiting],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: `live` changes as its pages come in: read the count again.
	useEffect(() => {
		if (missing === 0 || live.kind !== "ready" || !live.moreAfter || live.rows.length >= MAX_AUTO_PULL_ROWS) return;
		void pulling.overlap((ctx) => live.more(ctx));
	}, [missing, live]);

	const archiveLive = (session: WorkspaceId, touchedAt: EpochMs, leave?: () => void) => {
		if (marks === undefined) return;
		void awayAction.overlap(async (ctx) => {
			await marks.set({ workspace: session, row: session, mark: AwayAt.name, value: touchedAt }, ctx);
			await marks.set({ workspace: session, row: session, mark: Away.name, value: true }, ctx);
			leave?.();
		});
	};

	const restoreLive = (session: WorkspaceId) => {
		if (marks === undefined) return;
		void awayAction.overlap(async (ctx) => {
			await marks.set({ workspace: session, row: session, mark: AwayAt.name, value: NO_TIME }, ctx);
			await marks.set({ workspace: session, row: session, mark: Away.name, value: false }, ctx);
		});
	};

	const restoreLegacy = (session: WorkspaceId, move: MoveTick) => {
		void awayAction.overlap((ctx) => move.archiveWorkspace({ workspace: session, archived: false }, ctx));
	};

	const openLegacy = (session: WorkspaceId, archivedAt: EpochMs, move: MoveTick) => {
		if (marks === undefined || convertingRef.current.has(session)) return;
		convertingRef.current.add(session);
		setOpeningLegacy(new Set(convertingRef.current));
		void awayAction
			.overlap(async (ctx) => {
				await move.archiveWorkspace({ workspace: session, archived: false }, ctx);
				await marks.set({ workspace: session, row: session, mark: AwayAt.name, value: archivedAt }, ctx);
				await marks.set({ workspace: session, row: session, mark: Away.name, value: true }, ctx);
				links.open({ kind: "workspace", workspace: session });
			})
			.finally(() => {
				convertingRef.current.delete(session);
				setOpeningLegacy(new Set(convertingRef.current));
			});
	};

	const pick = (next: TabId) => {
		setTab(next);
		saveTab(next);
	};

	const awayHasMore = hasMore(awayLive) || hasMore(archived);
	const awayLoading = awayItems.length === 0 && (awayLive.kind === "loading" || archived.kind === "loading");
	const awayError =
		awayLive.kind === "failed" ? awayLive.error : archived.kind === "failed" ? archived.error : undefined;
	const awayUnavailable = awayItems.length === 0 && awayLive.kind === "unavailable" && archived.kind === "unavailable";

	const listLoading = tab === "away" ? awayLoading : live.kind === "loading";
	const listError = tab === "away" ? awayError : live.kind === "failed" ? live.error : undefined;
	const listUnavailable = tab === "away" ? awayUnavailable : live.kind === "unavailable";
	const canShowMore = tab === "away" ? awayHasMore : live.kind === "ready" && live.moreAfter;

	const showMore = () => {
		if (tab === "away") {
			void paging.run(async (ctx) => {
				if (awayLive.kind === "ready" && awayLive.moreAfter) await awayLive.more(ctx);
				if (archived.kind === "ready" && archived.moreAfter) await archived.more(ctx);
			});
			return;
		}
		if (live.kind === "ready" && live.moreAfter) void paging.run(live.more);
	};

	return (
		<section aria-label="Sessions" className={styles.section}>
			<div className={styles.tabs} data-roam-session-tabs="">
				{TABS.map((id) => {
					const { label, icon: Icon } = TAB[id];
					const more = id === "away" ? awayHasMore : hasMore(live);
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

			{listLoading ? (
				<div className={styles.emptyHint}>Loading…</div>
			) : listError !== undefined && count[tab] === 0 ? (
				<ErrorLine text={listError} />
			) : listUnavailable ? (
				<div className={styles.emptyHint}>Not available</div>
			) : count[tab] === 0 ? (
				<div className={styles.emptyHint}>{TAB[tab].empty}</div>
			) : (
				<ul className={styles.sessionList}>
					{tab === "away"
						? awayItems.map((entry) =>
								entry.kind === "live" ? (
									<AwayLiveItem
										key={entry.id}
										marksReady={marks !== undefined}
										model={model}
										onDelete={setDeleting}
										onRestore={restoreLive}
										row={entry.row}
										waiting={waiting}
									/>
								) : (
									<LegacyAwayItem
										archivedAt={entry.row.archivedAt}
										facts={kept[entry.row.workspace]}
										key={entry.id}
										marksReady={marks !== undefined}
										name={entry.row.name}
										onDelete={setDeleting}
										onOpen={openLegacy}
										onRestore={restoreLegacy}
										opening={openingLegacy.has(entry.row.workspace)}
										parent={entry.row.parent}
										root={model.root}
										session={entry.row.workspace}
									/>
								),
							)
						: rows.map((row) => (
								<LiveItem
									key={row.row}
									marksReady={marks !== undefined}
									model={model}
									onArchive={archiveLive}
									onDelete={setDeleting}
									row={row}
									waiting={waiting}
								/>
							))}
				</ul>
			)}
			{count[tab] > 0 && listError !== undefined ? <ErrorLine text={listError} /> : null}
			<ErrorLine text={awayAction.error} />
			{canShowMore ? (
				<button className={styles.moreBtn} onClick={showMore} type="button">
					Show more
				</button>
			) : null}
			{deleting === undefined ? null : (
				<DeleteConfirm
					deleting={deleting}
					onClose={() => setDeleting(undefined)}
					working={
						working.some((row) => row.row === deleting.session) ||
						awayRows.some((row) => row.row === deleting.session && isRunning(row, waiting))
					}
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
	marksReady,
	onArchive,
	onDelete,
}: {
	readonly row: SessionRow;
	readonly model: RailModel;
	readonly waiting: ReadonlySet<SessionId>;
	readonly marksReady: boolean;
	readonly onArchive: (session: WorkspaceId, touchedAt: EpochMs, leave?: () => void) => void;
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

	const leave = () => {
		if (selected) navigate(homePath([], CodingApp));
	};

	return (
		<SessionCard
			archive
			detail={detail}
			facts={facts}
			leave={leave}
			name={row.name}
			onDelete={onDelete}
			onMove={marksReady ? () => onArchive(row.row, row.touchedAt, leave) : undefined}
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

/** A live session marked Away: opens on click without restoring first, and keeps live facts. */
function AwayLiveItem({
	row,
	model,
	waiting,
	marksReady,
	onRestore,
	onDelete,
}: {
	readonly row: SessionRow;
	readonly model: RailModel;
	readonly waiting: ReadonlySet<SessionId>;
	readonly marksReady: boolean;
	readonly onRestore: (session: WorkspaceId) => void;
	readonly onDelete: (deleting: Deleting) => void;
}) {
	const railRow = useMemo(() => railRowOf(row), [row]);
	const selected = model.state.useSelected(railRow);
	const preHold = usePreHold();
	const liveStatus = statusOf(row, waiting);
	const running = isRunning(row, waiting);
	const shownStatus: Status = running ? liveStatus : "idle";
	const facts = useSessionFacts(row.row, row.touchedAt);
	const detail = running ? facts.step : undefined;
	const { placed, folder, folderPath, machine, branch, branchRead } = facts;
	useEffect(() => {
		saveSeen(row.row, { placed, folder, folderPath, machine, branch, branchRead });
	}, [row.row, placed, folder, folderPath, machine, branch, branchRead]);

	return (
		<SessionCard
			archive={false}
			detail={detail}
			facts={facts}
			leave={() => {
				if (selected) navigate(homePath([], CodingApp));
			}}
			name={row.name}
			onDelete={onDelete}
			onMove={marksReady ? () => onRestore(row.row) : undefined}
			parent={row.parent}
			root={model.root}
			session={row.row}
			status={shownStatus}
			time={<TimeAgo at={row.touchedAt} className={styles.sessionTime} />}
			word={running ? STATUS_LABEL[liveStatus] : "Archived"}
		>
			{(text) => (
				<a
					aria-current={selected ? "page" : undefined}
					className={`${styles.sessionLink} ${styles.sessionAway} ${selected ? styles.sessionLinkActive : ""}`}
					data-coding-row={row.row}
					data-session-status={shownStatus}
					href={model.linkOf(railRow)}
					onPointerDown={(event) => {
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

/** A legacy natively archived session: clicking converts it to mark-away and opens it. */
function LegacyAwayItem({
	session,
	parent,
	root,
	name,
	archivedAt,
	facts,
	marksReady,
	opening,
	onOpen,
	onRestore,
	onDelete,
}: {
	readonly session: WorkspaceId;
	readonly parent: WorkspaceId;
	readonly root: WorkspaceId;
	readonly name: string;
	readonly archivedAt: EpochMs;
	/** Where it worked when this browser last saw it live; none if it never did. */
	readonly facts: KeptFacts | undefined;
	readonly marksReady: boolean;
	readonly opening: boolean;
	readonly onOpen: (session: WorkspaceId, archivedAt: EpochMs, move: MoveTick) => void;
	readonly onRestore: (session: WorkspaceId, move: MoveTick) => void;
	readonly onDelete: (deleting: Deleting) => void;
}) {
	const place = useWorkspace(parent, NO_READ);
	const move = place.kind === "ready" ? place.held.can.move : undefined;
	const canOpen = move !== undefined && marksReady;

	return (
		<SessionCard
			archive={false}
			facts={facts && { ...facts, placed: true }}
			name={name}
			onDelete={onDelete}
			onMove={move === undefined ? undefined : () => onRestore(session, move)}
			parent={parent}
			root={root}
			session={session}
			status="idle"
			time={<TimeAgo at={archivedAt} className={styles.sessionTime} />}
			word="Archived"
		>
			{(text) =>
				canOpen ? (
					<button
						className={`${styles.sessionLink} ${styles.sessionAway} ${styles.sessionLinkButton}`}
						data-coding-row={session}
						disabled={opening}
						onClick={() => onOpen(session, archivedAt, move)}
						title={[name, facts?.folderPath].filter(Boolean).join("\n")}
						type="button"
					>
						{text}
					</button>
				) : (
					<div
						className={`${styles.sessionLink} ${styles.sessionAway}`}
						title={[name, facts?.folderPath].filter(Boolean).join("\n")}
					>
						{text}
					</div>
				)
			}
		</SessionCard>
	);
}

/**
 * One session's card, after Herdr's: always three lines high, so nothing moves between cards. Name and status; project
 * or folder, and time; what it does now (or why it failed), remote machine, git branch and subagents. Its labelled
 * Archive or Restore button takes the time's place on hover. A right click offers the same, and Delete… where the
 * person may move the session.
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
	onMove,
	onDelete,
	error,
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
	readonly onMove?: (() => void) | undefined;
	readonly onDelete: (deleting: Deleting) => void;
	readonly error?: string | undefined;
	readonly children: (text: ReactNode) => ReactNode;
}) {
	const names = useNames();
	const place = useWorkspace(parent, INFO);
	const held = place.kind === "ready" ? place.held : undefined;
	const canDelete = held?.can.move !== undefined;
	const info = held?.data.info;
	const placeName = parent === root || info === undefined ? undefined : names.place(info.kind, info.name);
	const label = archive ? "Archive" : "Restore";
	const asked = useRef(false);
	const askDelete = () => {
		asked.current = true;
		onDelete({ session, parent, name, leave });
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
			{onMove === undefined ? null : (
				<div className={styles.sessionActions}>
					<button
						aria-label={`${label} ${name}`}
						className={styles.sessionMove}
						onClick={onMove}
						title={archive ? "Move this session to Away" : "Bring this session back to Inbox"}
						type="button"
					>
						{archive ? <ArchiveIcon /> : <UnarchiveIcon />}
						{label}
					</button>
				</div>
			)}
			<ErrorLine text={error} />
		</>
	);
	if (onMove === undefined && !canDelete) {
		return (
			<li className={styles.sessionItem} data-roam-session-card="">
				{card}
			</li>
		);
	}

	return (
		<ContextMenu.Root>
			<ContextMenu.Trigger
				onContextMenu={() => {
					asked.current = false;
				}}
				render={<li className={styles.sessionItem} data-roam-session-card="" />}
			>
				{card}
			</ContextMenu.Trigger>
			<ContextMenu.Portal>
				<ContextMenu.Positioner>
					{/* Delete… hands the focus to its confirm; only a menu closed by key gives it back. */}
					<ContextMenu.Popup finalFocus={(closeType) => !asked.current && closeType === "keyboard"}>
						{onMove === undefined ? null : (
							<ContextMenu.Item icon={archive ? <ArchiveIcon /> : <UnarchiveIcon />} onClick={onMove}>
								{label}
							</ContextMenu.Item>
						)}
						{onMove !== undefined && canDelete ? <ContextMenu.Separator /> : null}
						{canDelete ? (
							<ContextMenu.Item className={styles.menuDanger} icon={<DeleteIcon />} onClick={askDelete}>
								Delete…
							</ContextMenu.Item>
						) : null}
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
	return list.kind === "ready" && list.moreAfter === true;
}

const NONE_WAITING: ReadonlySet<SessionId> = new Set();

/** The sessions holding a pending actionable Inbox request, read again as the Inbox moves. */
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
