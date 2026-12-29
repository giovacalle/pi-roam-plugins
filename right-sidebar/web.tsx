// The plugin's web facet. The sidebar has to live inside a session's frame, where opening a file reaches the session's
// panes. A side entry's `commands` is the only public place mounted there, so the plugin adds an entry no menu offers
// (`opens: "open"`) and draws the sidebar from its `commands`. Pi Roam's contract asks `commands` to draw nothing: an
// update may break this, so check the sidebar after each one.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, DockToRightIcon } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { RightSidebar, SidebarHost, ToggleRightSidebar } from "./sidebar.tsx";

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: SidebarHost,
			title: messages.message("title"),
			icon: DockToRightIcon,
			component: () => null,
			opens: "open",
			commands: RightSidebar,
		}),
	]);
	command(self, ToggleRightSidebar);
	self.contribute(Translations, messages.translations);
});
