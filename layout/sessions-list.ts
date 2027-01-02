// The rail's session lists and per-person Away marks: RailSessions holds every live session not marked Away below the
// rail's root; AwaySessions holds the live sessions marked Away so clicking one opens it without restoring first.
// Shared by the server facet (serves them) and the page (names and writes them).

import { bool, type EpochMs, int, marked, NO_TIME } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { piRoamLayoutPlugin } from "./plugin.ts";

/** Whether the person moved a session to the Away tab; the fallback `false` is stored as no mark. */
export const Away = piRoamLayoutPlugin.mark("away", bool(), false);

/**
 * The session's `touchedAt` when the person moved it to Away (on the server's clock, never the browser's): once
 * `touchedAt` advances past it (a new message or final answer), the session exits Away automatically.
 */
export const AwayAt = piRoamLayoutPlugin.mark("away-at", int<EpochMs>({ min: 0 }), NO_TIME);

export const RailSessions = piRoamLayoutPlugin.selection("rail-sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	where: marked(Away, false),
	sort: [{ by: "touchedAt", dir: "desc" }],
});

export const AwaySessions = piRoamLayoutPlugin.selection("away-sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	where: marked(Away, true),
	sort: [{ by: "touchedAt", dir: "desc" }],
});
