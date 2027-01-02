// Every live session under Pi, newest activity first, watched by the web facet for Done and Failed transitions.

import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { alertsPlugin } from "./plugin.ts";

export const AlertSessions = alertsPlugin.selection("alert-sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
