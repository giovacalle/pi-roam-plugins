// The plugin's web facet: the editor as a side entry of every session view (a tab per file; the "+" menu of the session's
// panes offers it) and the two commands its tabs handle (Save, mod+s; Open, mod+o), each bound to keys the person's
// keybindings may change.

import { defineFacet, lastName, Translations } from "@earendil-works/pi-roam/v1";
import { command, EditIcon } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { OpenFile, SaveFile, TextEditorPane } from "./contract.web.ts";
import { EditorPaneView } from "./editor-pane.tsx";
import { messages } from "./messages.ts";
import { editorRoute } from "./route.ts";

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: TextEditorPane,
			title: messages.message("title"),
			icon: EditIcon,
			component: EditorPaneView,
			route: editorRoute,
			// In a pane of its own beside the chat, as Files; a tab per file (the start tab's name is the entry's title); kept
			// mounted while another tab of its group shows, so switching away and back keeps the buffer where it was.
			placement: "beside",
			tabs: "each",
			keepMounted: true,
			tabTitle: (spot) => (spot === undefined ? undefined : lastName(spot.path)),
		}),
	]);
	command(self, SaveFile);
	command(self, OpenFile);
	self.contribute(Translations, messages.translations);
});
