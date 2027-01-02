// The plugin's server facet: serves the Away marks and the Selections the Inbox, Working and Away tabs list.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveMarks, serveSelections } from "@earendil-works/pi-roam/v1/server";
import { Away, AwayAt, AwaySessions, RailSessions } from "./sessions-list.ts";

export default defineFacet((host) => {
	serveMarks(host, [Away, AwayAt]);
	serveSelections(host, [RailSessions, AwaySessions]);
});
