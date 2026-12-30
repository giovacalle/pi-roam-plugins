// The editor, a session's side entry: a tab per file (`EditorPaneView`), and a tab listing the chat's folder. A file's
// tab reads the file through `TextFile` (`contract.ts`), shows it in CodeMirror, saves it with the snapshot it was
// read from, and polls the file's size and last change on disk: a change made otherwise reloads a clean buffer by
// itself, and a dirty one shows the conflict banner (reload theirs, or save mine over it). Unsaved edits are kept in a
// page slot (`draft.ts`) so they outlive a tab switch and a plugin reload; a full storage says so.

import { lastName, parentPath, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import {
	slotOf,
	useAction,
	useCommand,
	useComponent,
	useHeld,
	useHost,
	useMessages,
	useSheet,
	type ViewRoute,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { FilePicker } from "@earendil-works/pi-roam/v1/web/files";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type SidePartProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CodeEditor } from "./code-editor.tsx";
import { languageOf } from "./code-language.ts";
import { type FileText, type ReadAnswer, type RefusalReason, TextFile } from "./contract.ts";
import { OpenFile, SaveFile, TextEditorPane } from "./contract.web.ts";
import { type Draft, DraftSlot, draftPart } from "./draft.ts";
import styles from "./editor.module.css";
import { normalizeEol } from "./file-text.ts";
import { messages } from "./messages.ts";
import type { EditorSpot } from "./route.ts";
import { afterSaved, type OpenBuffer } from "./save-merge.ts";

/** How often an open file's size and last change on disk are asked for: a change made otherwise shows within it. */
const POLL_MS = 3000;

/** How long after the last keystroke an unsaved draft is written to its page slot. */
const DRAFT_MS = 700;

/** No state member of `TextFile` is read: the tab calls methods only. */
const NO_READ = [] as const;

/** An open file: its text now, the text it had when read or last saved, and the snapshot a save compares against. */
type Open = OpenBuffer;

/** A tab's state: loading, an open file, or why there is none. */
type State =
	| { readonly kind: "loading" }
	| { readonly kind: "refused"; readonly reason: RefusalReason; readonly size?: number }
	| Open;

/** The editor tab of session `session` at its route's spot: a file's editor, or the picker. */
export function EditorPaneView({ session, conversation, route }: SidePartProps<EditorSpot | undefined>) {
	const spot = route.value;
	if (spot === undefined) return <PickerTab conversation={conversation} route={route} session={session} />;
	return <FileTab key={`${spot.machine}\u001f${spot.path}`} session={session} spot={spot} />;
}

/**
 * The tab with no file: the files of the folder the chat works in, on its machine, each opened in a tab of its own
 * beside this one. Only a chat with no folder is asked for a machine (its home then).
 */
function PickerTab({
	conversation,
	route,
	session,
}: {
	readonly conversation: SidePartProps<EditorSpot | undefined>["conversation"];
	readonly route: ViewRoute<EditorSpot | undefined>;
	readonly session: SessionId;
}) {
	const { t } = useMessages(messages);
	const where = useConversationLocation(session, conversation);
	const machines = useMachines(session as unknown as WorkspaceId);
	const side = useSessionSide();
	const Picker = useComponent(FilePicker);
	const [picked, setPicked] = useState<MachineId | undefined>(undefined);
	const chosen = where.kind === "ready" ? where.chosen : null;
	const rows =
		where.kind === "ready" && chosen === null && machines.kind === "ready"
			? machines.rows.filter((row) => row.access === "use")
			: [];
	const machine = chosen?.machine ?? rows.find((row) => row.machine === picked)?.machine ?? rows[0]?.machine;
	const failure = where.kind === "failed" ? where.error : where.kind === "unavailable" ? where.why : undefined;
	return (
		<section className={styles.picker} data-text-editor-picker="">
			{rows.length > 1 ? (
				<div className={styles.machines}>
					{rows.map((row) => (
						<button
							aria-pressed={row.machine === machine}
							className={styles.machine}
							key={row.machine}
							onClick={() => setPicked(row.machine)}
							type="button"
						>
							{row.name}
						</button>
					))}
				</div>
			) : null}
			{failure === undefined ? null : <output className={styles.error}>{failure}</output>}
			{machine === undefined || Picker === undefined ? (
				failure === undefined ? (
					<p className={styles.note}>{t(where.kind === "loading" ? "loading" : "noMachine")}</p>
				) : null
			) : (
				<Picker
					frame="inline"
					// The chat moved to another folder: the list starts there.
					key={`${machine}\u001f${chosen?.folder ?? ""}`}
					machine={machine}
					onClose={NOTHING}
					onPick={(path) => {
						const spot = { machine, path };
						if (side === undefined) route.go(spot);
						else side.open(TextEditorPane, spot, { pending: false });
					}}
					start={chosen?.folder}
					workspace={session}
				/>
			)}
		</section>
	);
}

/** An inline picker never closes. */
const NOTHING = () => {};

/** The editor of one file: read, edit, save, reload on a change made otherwise, conflicts. */
function FileTab({ session, spot }: { readonly session: SessionId; readonly spot: EditorSpot }) {
	const { t } = useMessages(messages);
	const host = useHost();
	const side = useSessionSide();
	const hold = useHeld(TextFile, { workspace: session as unknown as WorkspaceId, machine: spot.machine }, NO_READ);
	const plain = hold.kind === "ready" ? hold.held.plain : undefined;
	const loadAction = useAction();
	const saveAction = useAction();
	const pollAction = useAction();
	const Picker = useComponent(FilePicker);
	const sheet = useSheet();
	const part = draftPart(session, spot.machine, spot.path);
	const draft = useMemo(() => slotOf(host, DraftSlot, part), [host, part]);
	const draftReady = useSyncExternalStore(draft.subscribe, draft.ready);
	const [state, setState] = useState<State>({ kind: "loading" });
	const [conflict, setConflict] = useState<ReadAnswer | undefined>(undefined);
	const [notice, setNotice] = useState<string | undefined>(undefined);
	const [problem, setProblem] = useState<string | undefined>(undefined);
	const [draftKept, setDraftKept] = useState(true);
	const [saving, setSaving] = useState(false);
	// The latest state and conflict, read by the timers' callbacks (which keep no old closure).
	const stateRef = useRef(state);
	useLayoutEffect(() => {
		stateRef.current = state;
	});
	const conflictRef = useRef(conflict);
	useLayoutEffect(() => {
		conflictRef.current = conflict;
	});
	const savingRef = useRef(false);
	// A counter a save or an applied disk change moves: a poll answered from before it is dropped.
	const epoch = useRef(0);
	// An unsaved draft waiting to be written (the debounce's timer, or the tab's unmount).
	const pendingDraft = useRef<Draft | null>(null);
	const wroteDraft = useRef(false);

	/** Whether the buffer holds something the file on disk doesn't (a draft with no baseline is always dirty). */
	const isDirty = (open: Open): boolean => open.saved === null || open.value !== open.saved;

	/** The file's words for a refusal (`size` for one too large). */
	const refusalText = (reason: RefusalReason, size?: number): string => {
		switch (reason) {
			case "binary":
				return t("refusedBinary");
			case "mixed-eol":
				return t("refusedMixed");
			case "too-large":
				return t("refusedLarge", t("size", size ?? 0));
			case "missing":
				return t("refusedMissing");
			case "is-directory":
				return t("refusedFolder");
			default:
				return t("refusedUnreadable");
		}
	};

	/** Drops the draft of this file: nothing unsaved is left. */
	const clearDraft = () => {
		pendingDraft.current = null;
		wroteDraft.current = false;
		draft.remove();
	};

	/**
	 * A clean buffer takes the file's text as it is on disk now. `dropDraft` takes the file's draft record with it: the
	 * person chose to reload, or a fresh read replaces a stale one — never another tab's draft on a plain disk change.
	 */
	const take = (answer: FileText, dropDraft: boolean) => {
		if (dropDraft) clearDraft();
		setState({
			kind: "open",
			value: answer.text,
			saved: answer.text,
			path: answer.path,
			base: answer.base,
			encoding: answer.encoding,
			eol: answer.eol,
			size: answer.size,
			mtimeMs: answer.mtimeMs,
		});
		setConflict(undefined);
	};

	/** What the disk says now, against the buffer: clean reloads, dirty shows the conflict. */
	const applyDisk = (answer: ReadAnswer) => {
		const open = stateRef.current.kind === "open" ? stateRef.current : undefined;
		if (open === undefined) return;
		epoch.current++;
		if (answer.kind === "text") {
			if (answer.base === open.base) {
				setState({ ...open, size: answer.size, mtimeMs: answer.mtimeMs });
				return;
			}
			if (!isDirty(open)) {
				// A clean tab takes the change; the file's draft record is not this tab's to remove.
				take(answer, false);
				setNotice(t("reloaded"));
			} else {
				setConflict(answer);
			}
			return;
		}
		if (!isDirty(open)) {
			setState({ kind: "refused", reason: answer.reason, size: answer.size });
			setConflict(undefined);
		} else {
			setConflict(answer);
		}
	};
	const applyDiskRef = useRef(applyDisk);
	useLayoutEffect(() => {
		applyDiskRef.current = applyDisk;
	});

	/** The first read of the file: its text, or a draft kept from before (a tab switched away from, a plugin reload). */
	const loadFile = useEffectEvent(async (reader: NonNullable<typeof plain>, live: () => boolean) => {
		const result = await loadAction.overlap((ctx) => reader.read({ path: spot.path }, ctx));
		if (!live() || result.kind !== "done") {
			if (live() && result.kind === "failed") setProblem(result.error ?? t("refusedUnreadable"));
			return;
		}
		const answer = result.value;
		const kept = draft.read();
		if (answer.kind === "refused") {
			// A draft kept from before is still the person's text: shown over this refusal, as a conflict to decide. No
			// baseline (`saved: null`): even an empty draft stays dirty until saved or dropped.
			if (kept.at > 0) {
				setState({
					kind: "open",
					value: normalizeEol(kept.text),
					saved: null,
					path: kept.path === "" ? spot.path : kept.path,
					base: kept.base,
					encoding: kept.encoding,
					eol: kept.eol,
					size: answer.size ?? 0,
					mtimeMs: 0,
				});
				setConflict(answer);
				wroteDraft.current = true;
				return;
			}
			setState({ kind: "refused", reason: answer.reason, size: answer.size });
			return;
		}
		if (kept.at > 0) {
			// Same file, same bytes and the draft holds nothing the disk lacks: the draft is stale, nothing unsaved.
			if (kept.path === answer.path && kept.base === answer.base && kept.text === answer.text) {
				draft.remove();
				take(answer, false);
				return;
			}
			// A draft kept from before: its base and path are what its edits started from, never this read's.
			setState({
				kind: "open",
				value: normalizeEol(kept.text),
				saved: answer.text,
				path: kept.path === "" ? answer.path : kept.path,
				base: kept.base,
				encoding: kept.encoding,
				eol: kept.eol,
				size: answer.size,
				mtimeMs: answer.mtimeMs,
			});
			if (kept.base !== answer.base || kept.path !== answer.path) {
				setConflict(answer);
				setNotice(undefined);
			}
			wroteDraft.current = true;
			return;
		}
		take(answer, false);
	});
	useEffect(() => {
		if (plain === undefined || !draftReady) return;
		let live = true;
		void loadFile(plain, () => live);
		return () => {
			live = false;
		};
	}, [plain, draftReady]);

	/** Asks the disk: its size and last change; when they differ from what this tab knows, reads the file and applies it. */
	const check = useEffectEvent(async (reader: NonNullable<typeof plain>, force: boolean) => {
		if (savingRef.current || (!force && document.hidden)) return;
		const seen = epoch.current;
		const pathNow = stateRef.current.kind === "open" ? stateRef.current.path : spot.path;
		const stamped = await pollAction.overlap((ctx) => reader.stamp({ path: pathNow }, ctx));
		if (stamped.kind !== "done" || seen !== epoch.current) return;
		const open = stateRef.current.kind === "open" ? stateRef.current : undefined;
		if (open === undefined) return;
		const stamp = stamped.value;
		if (stamp.kind === "refused") return;
		if (stamp.kind === "present" && stamp.size === open.size && stamp.mtimeMs === open.mtimeMs) return;
		const read = await pollAction.overlap((ctx) => reader.read({ path: open.path }, ctx));
		if (read.kind !== "done" || seen !== epoch.current) return;
		applyDiskRef.current(read.value);
	});
	useEffect(() => {
		if (plain === undefined || state.kind !== "open") return;
		let live = true;
		let busy = false;
		const tick = (force: boolean) => {
			if (busy || !live) return;
			busy = true;
			void check(plain, force).finally(() => {
				busy = false;
			});
		};
		const timer = setInterval(() => tick(false), POLL_MS);
		const onSignal = () => tick(true);
		document.addEventListener("visibilitychange", onSignal);
		window.addEventListener("focus", onSignal);
		return () => {
			live = false;
			clearInterval(timer);
			document.removeEventListener("visibilitychange", onSignal);
			window.removeEventListener("focus", onSignal);
		};
	}, [plain, state.kind]);

	// The draft: written to its page slot after a pause in typing, and when the tab unmounts.
	useEffect(() => {
		if (state.kind !== "open" || !draftReady) return;
		if (state.saved !== null && state.value === state.saved) {
			// Clean: this tab's own unsaved draft (pending or written) is dropped, so an undone edit never comes back. A
			// draft this tab never wrote — another editor's on the same file — is left where it is.
			if (pendingDraft.current !== null || wroteDraft.current) {
				pendingDraft.current = null;
				wroteDraft.current = false;
				draft.remove();
				setDraftKept(true);
			}
			return;
		}
		const next: Draft = {
			text: state.value,
			path: state.path,
			base: state.base,
			encoding: state.encoding,
			eol: state.eol,
			at: Date.now(),
		};
		pendingDraft.current = next;
		const timer = setTimeout(() => {
			const kept = draft.set(next);
			pendingDraft.current = null;
			wroteDraft.current = true;
			setDraftKept(kept);
		}, DRAFT_MS);
		return () => clearTimeout(timer);
	}, [state, draftReady, draft]);
	useEffect(
		() => () => {
			const pending = pendingDraft.current;
			if (pending !== null) {
				draft.set(pending);
				pendingDraft.current = null;
			}
		},
		[draft],
	);

	// The notice under the toolbar goes by itself.
	useEffect(() => {
		if (notice === undefined) return;
		const timer = setTimeout(() => setNotice(undefined), 4000);
		return () => clearTimeout(timer);
	}, [notice]);

	/** Saves the buffer as it is, against `base` (the buffer's own, or the conflict's current one to overwrite). */
	const save = async (baseOverride?: string) => {
		if (savingRef.current) return;
		const open = stateRef.current;
		if (open.kind !== "open" || plain === undefined) return;
		if (baseOverride === undefined && !isDirty(open) && conflictRef.current === undefined) return;
		const text = normalizeEol(open.value);
		const base = baseOverride ?? open.base;
		setSaving(true);
		savingRef.current = true;
		setProblem(undefined);
		// A poll answered from before this save is no longer about this buffer.
		epoch.current++;
		const result = await saveAction.run((ctx) =>
			plain.save({ path: open.path, text, base, encoding: open.encoding, eol: open.eol }, ctx),
		);
		setSaving(false);
		savingRef.current = false;
		if (result.kind === "busy") return;
		if (result.kind === "failed") {
			setProblem(result.error ?? t("refusedUnreadable"));
			return;
		}
		epoch.current++;
		const answer = result.value;
		switch (answer.kind) {
			case "saved":
			case "unchanged":
				// What the person typed while the save was out stays in the buffer: the baseline becomes what was written.
				setState((now) => (now.kind === "open" ? afterSaved(now, text, answer) : now));
				setConflict(undefined);
				setNotice(t("saved"));
				break;
			case "conflict":
				setConflict(answer.current);
				break;
			case "refused":
				setProblem(refusalText(answer.reason, answer.size));
				break;
		}
	};

	useCommand(SaveFile, state.kind === "open" && side !== undefined ? () => void save() : undefined);
	useCommand(OpenFile, side === undefined ? undefined : () => sheet.open("open"));

	/** Reloads the file as it is on disk now, dropping this tab's edits. */
	const reloadTheirs = () => {
		const current = conflictRef.current;
		if (current === undefined) return;
		if (current.kind === "text") {
			take(current, true);
			setNotice(t("reloaded"));
		} else {
			clearDraft();
			setState({ kind: "refused", reason: current.reason, size: current.size });
			setConflict(undefined);
		}
	};

	/** Saves this tab's text over what is on disk now (the conflict's current bytes as the base). */
	const overwriteTheirs = () => {
		const current = conflictRef.current;
		if (current === undefined) return;
		const base = current.kind === "text" ? current.base : current.reason === "missing" ? "" : current.base;
		if (base === undefined) return;
		setConflict(undefined);
		void save(base);
	};

	const open = state.kind === "open" ? state : undefined;
	const dirty = open !== undefined && isDirty(open);
	const conflictCanOverwrite =
		conflict !== undefined &&
		(conflict.kind === "text" || conflict.reason === "missing" || conflict.base !== undefined);
	const notReady = hold.kind === "unavailable" ? hold.why : hold.kind === "failed" ? hold.error : undefined;

	return (
		<section className={styles.file} data-text-editor-file={spot.path}>
			<header className={styles.bar}>
				<span className={styles.name} title={spot.path}>
					{lastName(spot.path)}
				</span>
				<span className={styles.path} title={spot.path}>
					{spot.path}
				</span>
				<span className={styles.spacer} />
				{notice === undefined ? null : (
					<output className={styles.notice} data-text-editor-notice="">
						{notice}
					</output>
				)}
				{dirty ? (
					<span className={styles.unsaved} data-text-editor-dirty="">
						{t("unsaved")}
					</span>
				) : null}
				<button
					className={styles.primary}
					data-text-editor-save=""
					disabled={!dirty || saving || plain === undefined}
					onClick={() => void save()}
					type="button"
				>
					{saving ? t("saving") : t("saveButton")}
				</button>
				<button
					className={styles.button}
					data-text-editor-open=""
					disabled={side === undefined || Picker === undefined}
					onClick={() => sheet.open("open")}
					type="button"
				>
					{t("openOther")}
				</button>
			</header>
			{notReady === undefined ? null : (
				<output className={styles.error} data-text-editor-denied="">
					{notReady}
				</output>
			)}
			{problem === undefined ? null : (
				<output className={styles.error} data-text-editor-problem="">
					{problem}
				</output>
			)}
			{conflict === undefined ? null : (
				<div className={styles.conflict} data-text-editor-conflict="">
					<span className={styles.conflictTitle}>{t("conflictTitle")}</span>
					<span className={styles.conflictText}>
						{conflict.kind === "text"
							? t("conflictText")
							: conflict.reason === "missing"
								? t("conflictDeleted")
								: t("conflictGone")}
					</span>
					<span className={styles.conflictActions}>
						<button
							className={styles.button}
							data-text-editor-reload=""
							disabled={saving}
							onClick={reloadTheirs}
							type="button"
						>
							{t("conflictReload")}
						</button>
						{conflictCanOverwrite ? (
							<button
								className={styles.button}
								data-text-editor-overwrite=""
								disabled={saving}
								onClick={overwriteTheirs}
								type="button"
							>
								{t("conflictOverwrite")}
							</button>
						) : null}
					</span>
				</div>
			)}
			{!draftKept ? (
				<output className={styles.warn} data-text-editor-draftlost="">
					{t("draftLost")}
				</output>
			) : null}
			{state.kind === "loading" ? <p className={styles.note}>{t("loading")}</p> : null}
			{state.kind === "refused" ? (
				<output className={styles.note} data-text-editor-refused={state.reason}>
					{refusalText(state.reason, state.size)}
				</output>
			) : null}
			{open === undefined ? null : (
				<CodeEditor
					className={styles.editor}
					label={spot.path}
					language={languageOf(spot.path)}
					onChange={(next) => setState((now) => (now.kind === "open" ? { ...now, value: next } : now))}
					testId={spot.path}
					value={open.value}
				/>
			)}
			{sheet.isOpen("open") && Picker !== undefined && side !== undefined ? (
				<Picker
					machine={spot.machine}
					onClose={sheet.close}
					onPick={(path) => {
						sheet.close();
						side.open(TextEditorPane, { machine: spot.machine, path }, { pending: false });
					}}
					start={parentPath(spot.path)}
					workspace={session}
				/>
			) : null}
		</section>
	);
}
