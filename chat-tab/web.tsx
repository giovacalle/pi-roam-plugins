// The plugin's web facet. A tab's title is a plain string its host gives, with no token for the chat's, so the plugin
// needs a place inside the session's frame to reach the tab from: a side entry's `commands` is the only public one, as
// in `bottom-terminals`. The entry itself is offered in no menu (`opens: "open"`).

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { ChatBubbleIcon } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { ChatTab, ChatTabHost } from "./chat-tab.tsx";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: ChatTabHost,
			title: messages.message("title"),
			icon: ChatBubbleIcon,
			component: () => null,
			opens: "open",
			commands: ChatTab,
		}),
	]);
});
