// An editor tab's unsaved draft, kept in a page slot so it outlives the tab being switched away from and a plugin
// reload (an apply remounts every component). Stored in browser storage too, as the person's own words (`evict:
// "last"`): a full storage gives up a draft only once nothing else of the person's is left. A draft names the `base`
// (the hash of the bytes of the file it was written from) and its canonical `path`: restored onto a file whose bytes or
// path are now another, those unsaved edits are a conflict, never silently merged.

import { num, obj, oneOf, type Static, str } from "@earendil-works/pi-roam/v1";
import { plugin } from "@earendil-works/pi-roam/v1/web";

const editorWeb = plugin("pi-roam-text-editor");

/** An unsaved draft of one file: its text (LF lines), the base it was written from, encoding and line endings. */
export const Draft = obj({
	text: str(),
	/** The canonical path of the file the draft was written from: a draft never follows a link retargeted since. */
	path: str(),
	base: str(),
	encoding: oneOf("utf-8", "utf-8-bom", "utf-16le", "utf-16be"),
	eol: oneOf("lf", "crlf", "cr"),
	/** When it was last written (`Date.now()`): 0 is no draft. */
	at: num({ min: 0 }),
});
export type Draft = Static<typeof Draft>;

/** No draft: the slot's first value. */
export const NO_DRAFT: Draft = { text: "", path: "", base: "", encoding: "utf-8", eol: "lf", at: 0 };

/** The draft of one file, by its part (`<session>/<machine>/<path…>`), kept for the page's life and this device. */
export const DraftSlot = editorWeb.pageSlot<Draft>("draft", {
	initial: NO_DRAFT,
	stored: { version: 2, schema: Draft, evict: "last" },
});

/** The draft's part in its slot: the session, the machine and the file's path, joined by a unit separator. */
export function draftPart(session: string, machine: string, path: string): string {
	return `${session}\u001f${machine}\u001f${path}`;
}
