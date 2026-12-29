// The rail's session list: every live session anywhere below the rail's root, newest activity first. Shared by the
// server facet (serves it) and the page (names it).

import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { piRoamLayoutPlugin } from "./plugin.ts";

export const RailSessions = piRoamLayoutPlugin.selection("rail-sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
