// The plugin's server facet: serves `TextFile { workspace, machine }`, admitted for a person with Use on the machine at
// the workspace (the right Pi Roam's own Files asks to write there: `placeAccess`; nothing wider) and only while. A
// call reaches the machine anew (`reachMachine`), places its path (`canonicalPath`: links resolved), and reads, saves
// or stamps the file through the machine's own `ExecutionEnv`. A save is atomic: the new bytes go into a temp file
// beside the target, carrying the target's mode, flushed, and renamed onto it only while the file on disk still hashes
// to the `base` the edits started from. Anything else is a conflict the page shows.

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
import { planSave } from "./save-plan.ts";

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
					return saveOf(at, request, ctx);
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

/** A file's bytes on disk now, or none there. */
type Snapshot =
	| { readonly kind: "missing" }
	| { readonly kind: "bytes"; readonly bytes: Uint8Array; readonly mtimeMs: number };

/** The file at canonical path `real` as it is now: its bytes, or none (`not_found`); a folder is the error `is-directory`. */
async function snapshotOf(at: MachineHost, real: string, context: Context): Promise<Snapshot> {
	const info = await at.env.fileInfo(real, context);
	if (!info.ok) {
		if (info.error.code === "not_found") return { kind: "missing" };
		throw fileFailure(info.error);
	}
	if (info.value.kind === "directory") throw refusal("is-directory");
	if (info.value.kind !== "file") throw refusal("unreadable");
	const bytes = await at.env.readBinaryFile(real, context);
	if (!bytes.ok) {
		if (bytes.error.code === "not_found") return { kind: "missing" };
		throw fileFailure(bytes.error);
	}
	return { kind: "bytes", bytes: bytes.value, mtimeMs: info.value.mtimeMs };
}

/** Whether two snapshots are the same file: both missing, or the same bytes. */
function sameSnapshot(one: Snapshot, other: Snapshot): boolean {
	if (one.kind === "missing" || other.kind === "missing") return one.kind === other.kind;
	return hashBytes(one.bytes) === hashBytes(other.bytes);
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

/** Saves `text` as `path` when the file on disk is still the `base` the edits started from, else answers the conflict. */
async function saveOf(at: MachineHost, request: SaveRequest, context: Context): Promise<SaveAnswer> {
	const { path, text, base, encoding, eol } = request;
	const placed = await placeOf(at, path, context);
	if (placed.kind === "failed") throw fileFailure(placed.error);
	const real = placed.real;
	if (real === undefined) return { kind: "refused", reason: "missing", message: messages.message("noFolder") };
	let current: Snapshot = { kind: "missing" };
	if (placed.kind === "there") current = await snapshotOf(at, real, context);
	const hash = current.kind === "bytes" ? hashBytes(current.bytes) : undefined;
	if (planSave(hash, base) !== "write") {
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
}

/**
 * Writes `bytes` to `real` atomically: into a temp file beside it, its mode the target's (when there is one, on a
 * POSIX machine), flushed, then renamed onto it — only while the file there is still `expected`. The file's mode, its
 * ownership where the user may keep it and whatever is below any link to it stay those of the file renamed over: the
 * entry at `real` (already canonical) is replaced, not the file behind a link.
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
		must(await at.env.writeFile(temp, bytes, context));
		if (at.platform === "posix" && expected.kind === "bytes") {
			// The target's mode onto the temp file: an executable stays one, a private file stays private. Refused when its
			// mode can't be read, never saved with other permissions.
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
			await at.env.remove(temp, { force: true }, BACKGROUND_CONTEXT);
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
		await at.env.remove(temp, { force: true }, BACKGROUND_CONTEXT);
		throw error;
	}
}

/** POSIX shell: file `$1`'s mode (octal) onto file `$2`; exits non-zero when the mode can't be read or set. */
const MODE_OF =
	'if stat --version >/dev/null 2>&1; then m=$(stat -c "%a" "$1") || exit 1; else m=$(stat -f "%Lp" "$1") || exit 1; fi; chmod "$m" "$2"';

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
