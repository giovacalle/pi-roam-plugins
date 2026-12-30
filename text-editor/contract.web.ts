// The plugin's web contract: its side entry in a session's area (a tab per file, and a tab of the chat's folder at its start) and
// the commands its tabs handle. Nothing another plugin needs, so nothing is exported but this plugin's own names.

import { type Command, EditIcon, plugin } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import { textEditorPlugin } from "./plugin.ts";
import type { EditorSpot } from "./route.ts";

/** The plugin's names on the page: its side entry's token. */
const editorWeb = plugin("pi-roam-text-editor");

/**
 * The editor, a side entry of `SessionParts` showing one text file of a machine (`~side/pi-roam-text-editor.file/…`),
 * a tab per file titled by its name, in a pane beside the chat; no spot is a tab listing the chat's folder. Offered in the
 * "+" menu of the session's panes; the File pane's files open in it from its own Open… control.
 */
export const TextEditorPane = editorWeb.sidePart<EditorSpot | undefined>("file");

/** Save the file the focused editor tab shows (`mod+s`); handled only inside an editor tab. */
export const SaveFile: Command = {
	id: textEditorPlugin.id("save"),
	title: messages.message("save"),
	keys: ["mod+s"],
};

/** Open another file in an editor tab of its own (`mod+o`); handled only inside an editor tab. */
export const OpenFile: Command = {
	id: textEditorPlugin.id("open"),
	title: messages.message("open"),
	icon: EditIcon,
	keys: ["mod+o"],
};
