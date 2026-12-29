// The plugin's web facet. The panel has to live inside a session's frame, so its button shows in the title bar and
// its panel stands under the chat: a side entry's `commands` is the only public place mounted there, so the plugin
// adds an entry no menu offers (`opens: "open"`) and draws the button and the panel from its `commands`. Pi Roam's
// contract asks `commands` to draw nothing: an update may break this, so check the panel after each one.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command, TerminalIcon } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { BottomTerminals, BottomTerminalsHost, ToggleBottomTerminals } from "./panel.tsx";

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: BottomTerminalsHost,
			title: messages.message("title"),
			icon: TerminalIcon,
			component: () => null,
			opens: "open",
			commands: BottomTerminals,
		}),
	]);
	command(self, ToggleBottomTerminals);
	self.contribute(Translations, messages.translations);
});
