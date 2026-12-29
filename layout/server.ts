// The plugin's server facet: serves the Selection the Inbox and Working tabs list.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveSelections } from "@earendil-works/pi-roam/v1/server";
import { RailSessions } from "./sessions-list.ts";

export default defineFacet((host) => {
	serveSelections(host, [RailSessions]);
});
