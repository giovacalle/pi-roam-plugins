// The plugin's contract (`@earendil-works/pi-roam/v1/text-editor`): what the page and the server agree on. One text
// file of a machine as the editor reads and writes it: its text with the encoding and line endings its bytes carry,
// the hash of the bytes an edit started from (`base`), its size and last change. A save writes only when the file on
// disk still hashes to `base`; otherwise the answer is a conflict naming what is there now, and the person chooses.

import {
	int,
	lit,
	MessageSchema,
	method,
	num,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { FilePath } from "@earendil-works/pi-roam/v1/files";
import { textEditorPlugin } from "./plugin.ts";

export { EDIT_LIMIT } from "./file-text.ts";

/** How a file's text is encoded in its bytes. */
export const Encoding = oneOf("utf-8", "utf-8-bom", "utf-16le", "utf-16be");
export type Encoding = Static<typeof Encoding>;

/** How its lines end. */
export const Eol = oneOf("lf", "crlf", "cr");
export type Eol = Static<typeof Eol>;

/** Why a file can't be read or written as text here. */
export const RefusalReason = oneOf(
	"missing",
	"is-directory",
	"binary",
	"mixed-eol",
	"too-large",
	"unreadable",
	"unchanged",
);
export type RefusalReason = Static<typeof RefusalReason>;

/** A file read as text: what the editor shows, and the snapshot a save compares against. */
export const FileText = obj({
	kind: lit("text"),
	/** The file's full path on its machine, links resolved. */
	path: str(),
	/** Its text in LF lines. */
	text: str(),
	/** The SHA-256 of its bytes, lower case hex: the snapshot the edits start from. */
	base: str(),
	encoding: Encoding,
	eol: Eol,
	size: int({ min: 0 }),
	mtimeMs: num({ min: 0 }),
});
export type FileText = Static<typeof FileText>;

/** A file not read as text: why, its size where known, and the hash of its bytes where there are bytes. */
export const ReadRefusal = obj({
	kind: lit("refused"),
	reason: RefusalReason,
	size: opt(int({ min: 0 })),
	/** The hash of the bytes there now: an overwrite replaces them. */
	base: opt(str()),
	message: opt(MessageSchema),
});
export type ReadRefusal = Static<typeof ReadRefusal>;

/** What reading a file answers: its text, or why it is none. */
export const ReadAnswer = union([FileText, ReadRefusal]);
export type ReadAnswer = Static<typeof ReadAnswer>;

/** What saving answers: the file written, a conflict with what is on disk now, or a refusal. */
export const SaveAnswer = union([
	obj({
		kind: lit("saved"),
		base: str(),
		size: int({ min: 0 }),
		mtimeMs: num({ min: 0 }),
	}),
	obj({
		kind: lit("unchanged"),
		base: str(),
		size: int({ min: 0 }),
		mtimeMs: num({ min: 0 }),
	}),
	obj({ kind: lit("conflict"), current: ReadAnswer }),
	obj({ kind: lit("refused"), reason: RefusalReason, message: opt(MessageSchema), size: opt(int({ min: 0 })) }),
]);
export type SaveAnswer = Static<typeof SaveAnswer>;

/** What the page asks while a file is open: whether its size and last change on disk are still the ones it knows. */
export const StampAnswer = union([
	obj({ kind: lit("present"), size: int({ min: 0 }), mtimeMs: num({ min: 0 }) }),
	obj({ kind: lit("missing") }),
	obj({ kind: lit("refused"), reason: RefusalReason, message: opt(MessageSchema) }),
]);
export type StampAnswer = Static<typeof StampAnswer>;

/**
 * What a call admits: a person with Use on the machine at the workspace — the right Pi Roam's own Files asks to
 * write a file there (`Files.upload`, `Files.makeFolder`). Nothing wider, and no role of its own.
 */
export const EditorAdmitted = obj({ access: lit("use") });
export type EditorAdmitted = Static<typeof EditorAdmitted>;

/**
 * One machine's files as text, from `workspace`: held by a page showing an editor, admitted for a person with Use on
 * the machine there (`placeAccess`), live. Every call places its path first (`canonicalPath` on the machine): full,
 * links resolved. No state members: the page asks with its own timers.
 */
export const TextFile = textEditorPlugin.remote("textfile", {
	version: 1,
	params: { workspace: WorkspaceId, machine: MachineId },
	hostAddress: () => Server(),
	admission: EditorAdmitted,
	methods: {
		/** Reads file `path`: its text with its encoding and line endings, or why it is no text. */
		read: method(obj({ path: FilePath }), ReadAnswer),
		/**
		 * Saves `text` (LF lines) as file `path`, in `encoding` with `eol`, only while the file on disk still hashes
		 * to `base` (`""`: no file there yet). Answers the new snapshot, or the conflict with what is there now.
		 */
		save: method(obj({ path: FilePath, text: str(), base: str(), encoding: Encoding, eol: Eol }), SaveAnswer),
		/** File `path`'s size and last change on disk now: what the page polls to notice a change made otherwise. */
		stamp: method(obj({ path: FilePath }), StampAnswer),
	},
});
