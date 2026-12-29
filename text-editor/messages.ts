// The plugin's texts: what the editor and its refusals say.

import { formatBytes } from "@earendil-works/pi-roam/v1";
import { textEditorPlugin } from "./plugin.ts";

/** The plugin's texts, by key. */
export const messages = textEditorPlugin.messages({
	en: {
		// The side entry's name, in the "+" menu and as a tab's title while no file is open.
		title: "Text editor",
		// The tab with no file: choose a file on a machine.
		pickTitle: "Choose a file to edit",
		pickMachine: "Machine",
		pickFile: "Choose file…",
		pickStart: "Editing opens a tab of its own; Save writes the file where the machine is.",
		// The commands.
		save: "Save file",
		open: "Open file…",
		reload: "Reload from disk",
		// The file's own controls and state.
		saveButton: "Save",
		openOther: "Open…",
		saving: "Saving…",
		saved: "Saved",
		reloaded: "Reloaded from disk",
		unsaved: "Unsaved",
		loading: "Loading…",
		// The conflict banner: the file changed on disk while this tab holds edits.
		conflictTitle: "The file changed on disk",
		conflictText: "It is not the file this tab opened. Reload theirs, or save yours over it.",
		conflictReload: "Reload theirs",
		conflictOverwrite: "Save mine over it",
		conflictDeleted: "The file was deleted on disk. Saving makes it again with your text.",
		conflictGone: "The file is no longer text this editor can reload. Saving replaces it with your text.",
		// The draft warning: unsaved text this device could not keep.
		draftLost: "Unsaved edits can't be kept on this device: storage is full or refused. Save before leaving.",
		// Refusals of a file.
		refusedBinary: "This is a binary file: it can't be edited here.",
		refusedMixed: "This file mixes line endings: it can't be edited here without changing them.",
		refusedLarge: (size: string) => `This file is ${size}: too large to edit here (the limit is 512 kB).`,
		refusedMissing: "This file is not there.",
		refusedFolder: "This is a folder, not a file.",
		refusedUnreadable: "This file can't be read.",
		refusedUnchanged: "Nothing was written.",
		// The machine or the right to edit it is not there.
		needsUse: "Editing a file needs Use on this machine.",
		unreachable: "This machine can't be reached.",
		noFolder: "The file's folder is not there.",
		size: (bytes: number) => formatBytes(bytes),
		// Where the file is, on another machine.
		onMachine: (name: string) => `on ${name}`,
	},
});
