// What a save's answer does to an open tab's buffer (pure, tested): the baseline moves to what was written, the text
// in the editor stays whatever it is now — a keystroke typed while the save was out is never overwritten by the text
// that went out.

import type { Encoding, Eol } from "./contract.ts";

/** An open tab's buffer as the merge reads it. */
export type OpenBuffer = {
	readonly kind: "open";
	readonly value: string;
	readonly saved: string;
	readonly path: string;
	readonly base: string;
	readonly encoding: Encoding;
	readonly eol: Eol;
	readonly size: number;
	readonly mtimeMs: number;
};

/** What the file on disk is after a save that wrote `written` (the text sent). */
export type SavedFile = {
	readonly base: string;
	readonly size: number;
	readonly mtimeMs: number;
};

/** `open` after a save of `written` landed as `answer`: the editor's text stays as it is now, the baseline is `written`. */
export function afterSaved(open: OpenBuffer, written: string, answer: SavedFile): OpenBuffer {
	return { ...open, saved: written, base: answer.base, size: answer.size, mtimeMs: answer.mtimeMs };
}
