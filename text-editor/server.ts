// The plugin's server facet: serves `TextFile { workspace, machine }`, admitted for a person with Use on the machine at
// the workspace (the right Pi Roam's own Files asks to write there: `placeAccess`; nothing wider) and only while. A
// call reaches the machine anew (`reachMachine`), places its path (`canonicalPath`: links resolved), and reads, saves
// or stamps the file through the machine's own `ExecutionEnv`. A save is atomic: the new bytes go into a temp file
// beside the target, created private, carrying the target's mode, flushed, and renamed onto it only while the file on
// disk still hashes to the `base` the edits started from. Saves of one file are queued one behind the other here, so
// two of this plugin's own never both pass the check; another process writing the same file in the same instant is the
// residual race a filesystem's compare-and-swap would close. Anything else is a conflict the page shows.

import { randomUUID } from "node:crypto";
import {
	type Admission,
	type AdmitSelf,
	allow,
	appendedPath,
	BACKGROUND_CONTEXT,
	type Context,
	type Ctx,
	constant,
	defineFacet,
	deny,
	invalid,
	lastName,
	type PiRoamPrincipal,
	parentPath,
	type Reference,
	reportError,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { callerOfPrincipal, type FileError, type Result, Things } from "@earendil-works/pi-roam/v1/server";
import {
	MachineConnections,
	type MachineHost,
	type MachineKeep,
	reachMachine,
} from "@earendil-works/pi-roam/v1/server/environments";
import { placeAccess } from "@earendil-works/pi-roam/v1/server/files";
import {
	EDIT_LIMIT,
	type EditorAdmitted,
	type Encoding,
	type Eol,
	type ReadAnswer,
	type SaveAnswer,
	type StampAnswer,
	TextFile,
} from "./contract.ts";
import { decodeText, encodeText } from "./file-text.ts";
import { hashBytes } from "./hash.ts";
import { messages } from "./messages.ts";
import { type Current, planSave } from "./save-plan.ts";

/**
 * The largest file whose bytes a save or a conflict compares (reads them to name them by their SHA-256). A larger one
 * is never read whole here: it is refused as too large, and no save overwrites it.
 */
const HASH_LIMIT = 8 * 1024 * 1024;

/** Why a file is no text this editor edits: a refusal of its own, no machine error behind it. */
type Refusal = "missing" | "is-directory" | "unreadable" | "binary" | "mixed-eol";

/** The plugin's server facet: `TextFile` (see the file's head). */
export default defineFacet((host) => {
	host.serve(
		TextFile,
		({ workspace, machine }, _principal, _admitted, self) => {
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			const reach = (ctx: Ctx<PiRoamPrincipal>) => reached(things, keep.value, workspace, machine, ctx);
			return {
				read: async ({ path }, ctx) => {
					const at = await reach(ctx);
					return readOf(at, path, ctx);
				},
				save: async (request, ctx) => {
					const at = await reach(ctx);
					return saveOf(at, machine, request, ctx);
				},
				stamp: async ({ path }, ctx) => {
					const at = await reach(ctx);
					return stampOf(at, path, ctx);
				},
			};
		},
		{ admit: admitEditor },
	);
});

/** What `TextFile` admits: a person with Use on the machine at the workspace (the right Files asks to write there). */
function admitEditor(
	params: { readonly workspace: WorkspaceId; readonly machine: MachineId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<EditorAdmitted>> {
	const caller = callerOfPrincipal(principal);
	if (caller.kind !== "person") return constant(NOT_A_PERSON);
	return self.derive([placeAccess(params, caller, self)], ([access]) => {
		switch (access.kind) {
			case "use":
				return USE;
			case "read":
				return deny("text-editor: editing a file needs Use on the machine", messages.message("needsUse"));
			case "none":
				return deny(access.denial.text, access.denial.message);
		}
	});
}

/** Use's allow: one value. */
const USE: Admission<EditorAdmitted> = allow({ access: "use" });

/** The denial of anyone but a person. */
const NOT_A_PERSON: Admission<never> = deny("text-editor: files are for people");

/** Machine `machine`'s host as the server reaches it in `workspace` now (through the keeper); refused when it can't be. */
async function reached(
	things: Reference<typeof Things>,
	keep: MachineKeep,
	workspace: WorkspaceId,
	machine: MachineId,
	context: Context,
): Promise<MachineHost> {
	let at: MachineHost | undefined;
	try {
		at = await reachMachine(things, keep, workspace, machine, context);
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		throw invalid("args", `text-editor: machine ${machine} can't be reached: ${String(error)}`, {
			message: messages.message("unreachable"),
		});
	}
	if (at === undefined)
		throw invalid("args", `text-editor: machine ${machine} can't be reached here`, {
			message: messages.message("unreachable"),
		});
	return at;
}

/** Where a path is on a machine: its canonical path (links resolved), or a missing path's place (its folder resolved, the name joined). */
type Placed =
	| { readonly kind: "there"; readonly real: string }
	| { readonly kind: "missing"; readonly real?: string }
	| { readonly kind: "failed"; readonly error: FileError };

async function placeOf(at: MachineHost, path: string, context: Context): Promise<Placed> {
	const real = await at.env.canonicalPath(path, context);
	if (real.ok) return { kind: "there", real: real.value };
	if (real.error.code !== "not_found") return { kind: "failed", error: real.error };
	const parent = parentPath(path);
	const name = lastName(path);
	if (parent === undefined || name === undefined || name === "") return { kind: "missing" };
	const up = await at.env.canonicalPath(parent, context);
	if (!up.ok) return up.error.code === "not_found" ? { kind: "missing" } : { kind: "failed", error: up.error };
	const joined = appendedPath(up.value, name);
	return joined === undefined ? { kind: "missing" } : { kind: "missing", real: joined };
}

/**
 * Where a save writes: file `path`'s folder resolved through links, its last name joined as typed — the last component
 * is never followed, so a file replaced by a link to another is not written through: the rename would replace the
 * link itself, and the snapshot refuses a link outright (`snapshotOf`).
 */
async function placeForSave(at: MachineHost, path: string, context: Context): Promise<string | undefined> {
	const parent = parentPath(path);
	const name = lastName(path);
	if (parent === undefined || name === undefined || name === "") return undefined;
	const up = await at.env.canonicalPath(parent, context);
	if (!up.ok) return undefined;
	return appendedPath(up.value, name);
}

/** A file on disk now: its bytes (within `HASH_LIMIT`), too large to read, a link where a plain file was, or none. */
type Snapshot =
	| { readonly kind: "missing" }
	| { readonly kind: "bytes"; readonly bytes: Uint8Array; readonly mtimeMs: number }
	| { readonly kind: "huge"; readonly size: number; readonly mtimeMs: number }
	| { readonly kind: "link" };

/** The file at canonical path `real` as it is now; a folder is the refusal `is-directory`. */
async function snapshotOf(at: MachineHost, real: string, context: Context): Promise<Snapshot> {
	// Never the last component: `real` is a canonical path already; if a link took its place, it is not the file the
	// edits started from (nor a file to write over).
	const opened = await at.env.openBinaryReader(real, { noFollow: true }, context);
	if (!opened.ok) {
		if (opened.error.code === "not_found") return { kind: "missing" };
		if (opened.error.code === "invalid") return { kind: "link" };
		throw fileFailure(opened.error);
	}
	try {
		const info = await opened.value.info(context);
		if (!info.ok) throw fileFailure(info.error);
		if (info.value.kind === "directory") throw refusal("is-directory");
		if (info.value.kind !== "file") throw refusal("unreadable");
		// A file past the hash limit is never read whole: its size is enough to refuse it.
		if (info.value.size > HASH_LIMIT) return { kind: "huge", size: info.value.size, mtimeMs: info.value.mtimeMs };
		// Read at most one byte past the limit: a file that grew since the stat is seen whole only if it fits.
		const bytes = await opened.value.read(0, HASH_LIMIT + 1, context);
		if (!bytes.ok) throw fileFailure(bytes.error);
		if (bytes.value.length > HASH_LIMIT)
			return { kind: "huge", size: Math.max(info.value.size, bytes.value.length), mtimeMs: info.value.mtimeMs };
		return { kind: "bytes", bytes: bytes.value, mtimeMs: info.value.mtimeMs };
	} finally {
		await opened.value.close(context);
	}
}

/** Whether two snapshots are the same file: both missing, or the same bytes. A file too large to read is never the same. */
function sameSnapshot(one: Snapshot, other: Snapshot): boolean {
	if (one.kind === "missing" || other.kind === "missing") return one.kind === other.kind;
	if (one.kind === "huge" || other.kind === "huge" || one.kind === "link" || other.kind === "link") return false;
	return hashBytes(one.bytes) === hashBytes(other.bytes);
}

/** `snapshot` as a save compares against it. */
function currentOf(snapshot: Snapshot): Current {
	if (snapshot.kind === "missing") return { kind: "missing" };
	if (snapshot.kind === "huge" || snapshot.kind === "link") return { kind: "unreadable" };
	return { kind: "bytes", hash: hashBytes(snapshot.bytes) };
}

/** Reads file `path`: its text with its encoding and line endings, or why it is no text. */
async function readOf(at: MachineHost, path: string, context: Context): Promise<ReadAnswer> {
	const placed = await placeOf(at, path, context);
	if (placed.kind === "failed") throw fileFailure(placed.error);
	if (placed.kind === "missing") return { kind: "refused", reason: "missing" };
	const snapshot = await snapshotOf(at, placed.real, context);
	if (snapshot.kind === "missing") return { kind: "refused", reason: "missing" };
	return described(placed.real, snapshot);
}

/** `snapshot` as the page reads it: the text with its encoding and line endings, or why it is no text. */
function described(real: string, snapshot: Exclude<Snapshot, { readonly kind: "missing" }>): ReadAnswer {
	if (snapshot.kind === "link") return { kind: "refused", reason: "unreadable" };
	if (snapshot.kind === "huge") return { kind: "refused", reason: "too-large", size: snapshot.size };
	const { bytes, mtimeMs } = snapshot;
	if (bytes.length > EDIT_LIMIT) return { kind: "refused", reason: "too-large", size: bytes.length };
	const base = hashBytes(bytes);
	const decoded = decodeText(bytes);
	if (decoded.kind === "refused") return { kind: "refused", reason: decoded.reason, size: bytes.length, base };
	return {
		kind: "text",
		path: real,
		text: decoded.text,
		base,
		encoding: decoded.encoding,
		eol: decoded.eol,
		size: bytes.length,
		mtimeMs,
	};
}

/** What a save asks, as its method receives it. */
type SaveRequest = {
	readonly path: string;
	readonly text: string;
	readonly base: string;
	readonly encoding: Encoding;
	readonly eol: Eol;
};

/** Saves of one file, queued one behind the other: a key's promise resolves when the save holding it ends. */
const queues = new Map<string, Promise<void>>();

/** Runs `work` after every earlier call with the same `key` ended. */
async function serialized<T>(key: string, work: () => Promise<T>): Promise<T> {
	const previous = queues.get(key) ?? Promise.resolve();
	let done: () => void = () => {};
	const gate = new Promise<void>((resolve) => {
		done = resolve;
	});
	const queued = previous.then(() => gate);
	queues.set(key, queued);
	await previous;
	try {
		return await work();
	} finally {
		done();
		if (queues.get(key) === queued) queues.delete(key);
	}
}

/** Saves `text` as `path` when the file on disk is still the `base` the edits started from, else answers the conflict. */
async function saveOf(
	at: MachineHost,
	machine: MachineId,
	request: SaveRequest,
	context: Context,
): Promise<SaveAnswer> {
	const { path, text, base, encoding, eol } = request;
	const real = await placeForSave(at, path, context);
	if (real === undefined) return { kind: "refused", reason: "missing", message: messages.message("noFolder") };
	// One queue per file on its machine, whatever workspace (session) asked: two sessions editing one file queue too.
	const key = `${machine}\u001f${real}`;
	return serialized(key, async () => {
		const current = await snapshotOf(at, real, context);
		if (planSave(currentOf(current), base) !== "write") {
			return {
				kind: "conflict",
				current: current.kind === "missing" ? { kind: "refused", reason: "missing" } : described(real, current),
			};
		}
		const bytes = encodeText(text, encoding, eol);
		if (bytes.length > EDIT_LIMIT) return { kind: "refused", reason: "too-large", size: bytes.length };
		const written = await writeAtomically(at, real, bytes, current, context);
		if (!written.written) {
			return {
				kind: "conflict",
				current:
					written.current.kind === "missing"
						? { kind: "refused", reason: "missing" }
						: described(real, written.current),
			};
		}
		return { kind: "saved", base: hashBytes(bytes), size: bytes.length, mtimeMs: written.mtimeMs };
	});
}

/**
 * Writes `bytes` to `real` atomically: into a temp file beside it, created private (0600) where the machine is POSIX
 * and the file it replaces exists, carrying the target's mode (a refused save when its mode can't be kept), flushed,
 * then renamed onto it — only while the file there is still `expected`. The entry at `real` (already canonical) is
 * replaced, not the file behind a link. A temp file never outlives this call: removed before a conflict is answered and
 * reported when its removal fails.
 */
async function writeAtomically(
	at: MachineHost,
	real: string,
	bytes: Uint8Array,
	expected: Snapshot,
	context: Context,
): Promise<
	{ readonly written: true; readonly mtimeMs: number } | { readonly written: false; readonly current: Snapshot }
> {
	const folder = parentPath(real);
	const name = lastName(real);
	if (folder === undefined || name === undefined)
		throw invalid("args", `text-editor: ${real} names no file`, { message: messages.message("refusedUnreadable") });
	const temp = appendedPath(folder, `.${name}.pi-roam-text-editor-${randomUUID()}.tmp`);
	if (temp === undefined)
		throw invalid("args", `text-editor: ${real} names no file`, { message: messages.message("refusedUnreadable") });
	try {
		if (at.platform === "posix" && expected.kind === "bytes") {
			// A private temp file (0600) the text is written into, then the target's mode onto it: an executable stays
			// one, a private file stays private from the first byte. Refused when the mode can't be kept.
			const made = await at.env.exec(["sh", "-c", PRIVATE_FILE, "sh", temp], undefined, context);
			if (!made.ok || made.value.exitCode !== 0)
				throw invalid("args", `text-editor: no temp file for ${real}`, {
					message: messages.message("refusedUnreadable"),
				});
		}
		must(await at.env.writeFile(temp, bytes, context));
		if (at.platform === "posix" && expected.kind === "bytes") {
			const copied = await at.env.exec(["sh", "-c", MODE_OF, "sh", real, temp], undefined, context);
			if (!copied.ok || copied.value.exitCode !== 0) {
				throw invalid("args", `text-editor: ${real}'s mode could not be kept`, {
					message: messages.message("refusedUnreadable"),
				});
			}
		}
		must(await at.env.flushFile(temp, context));
		const now = await snapshotOf(at, real, context);
		if (!sameSnapshot(now, expected)) {
			await dropTemp(at, temp);
			return { written: false, current: now };
		}
		must(await at.env.renameFile(temp, real, context));
		const flushed = await at.env.flushDir(folder, BACKGROUND_CONTEXT);
		if (!flushed.ok)
			reportError(
				`text-editor: the folder ${folder} was not flushed after a save`,
				flushed.error,
				BACKGROUND_CONTEXT,
			);
		const info = await at.env.fileInfo(real, context);
		return { written: true, mtimeMs: info.ok ? info.value.mtimeMs : Date.now() };
	} catch (error) {
		await dropTemp(at, temp);
		throw error;
	}
}

/** POSIX shell: temp file `$1` made private (0600), empty, or exit non-zero. */
const PRIVATE_FILE = 'umask 077 && : > "$1"';

/** POSIX shell: file `$1`'s mode (octal) onto file `$2`; exits non-zero when the mode can't be read or set. */
const MODE_OF =
	'if stat --version >/dev/null 2>&1; then m=$(stat -c "%a" "$1") || exit 1; else m=$(stat -f "%Lp" "$1") || exit 1; fi; chmod "$m" "$2"';

/** Removes a temp file; a failure is reported, never silent (the text is safe, the name is left behind). */
async function dropTemp(at: MachineHost, temp: string): Promise<void> {
	// A background context: the call's own may be aborted (a cancelled save still cleans up its temp file).
	const removed = await at.env.remove(temp, { force: true }, BACKGROUND_CONTEXT);
	if (!removed.ok)
		reportError(`text-editor: the temp file ${temp} was not removed`, removed.error, BACKGROUND_CONTEXT);
}

/** File `path`'s size and last change on disk now: what the page polls to notice a change made otherwise. */
async function stampOf(at: MachineHost, path: string, context: Context): Promise<StampAnswer> {
	const placed = await placeOf(at, path, context);
	if (placed.kind === "failed") return refusedOfFileError(placed.error);
	if (placed.kind === "missing") return { kind: "missing" };
	const info = await at.env.fileInfo(placed.real, context);
	if (!info.ok) return info.error.code === "not_found" ? { kind: "missing" } : refusedOfFileError(info.error);
	if (info.value.kind === "directory") return { kind: "refused", reason: "is-directory" };
	if (info.value.kind !== "file") return { kind: "refused", reason: "unreadable" };
	return { kind: "present", size: info.value.size, mtimeMs: info.value.mtimeMs };
}

/** A machine's file failure as a stamp answers it. */
function refusedOfFileError(error: FileError): StampAnswer {
	if (error.code === "not_found") return { kind: "missing" };
	if (error.code === "is_directory") return { kind: "refused", reason: "is-directory" };
	return { kind: "refused", reason: "unreadable", message: messages.message("refusedUnreadable") };
}

/** `result`'s value, or its failure as a refusal. */
function must<T>(result: Result<T, FileError>): T {
	if (result.ok) return result.value;
	throw fileFailure(result.error);
}

/** A machine's file failure as a chord refusal, with words for people where the plugin has them. */
function fileFailure(error: FileError) {
	return invalid("args", `text-editor: ${error.message}`, { message: refusedMessage(error) });
}

/** The refusal of a file this editor doesn't edit (a reason of its own, no file's words). */
function refusal(reason: Refusal) {
	return invalid("args", `text-editor: ${reason}`, { message: messageOf(reason) });
}

function refusedMessage(error: FileError) {
	switch (error.code) {
		case "not_found":
			return messages.message("refusedMissing");
		case "is_directory":
			return messages.message("refusedFolder");
		default:
			return messages.message("refusedUnreadable");
	}
}

function messageOf(reason: Refusal) {
	switch (reason) {
		case "missing":
			return messages.message("refusedMissing");
		case "is-directory":
			return messages.message("refusedFolder");
		case "binary":
			return messages.message("refusedBinary");
		case "mixed-eol":
			return messages.message("refusedMixed");
		default:
			return messages.message("refusedUnreadable");
	}
}
