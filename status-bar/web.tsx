// The plugin's web facet: the footer, drawn for the page's life and shown under the coding app's centre.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { StatusBar } from "./status-bar.tsx";

export default defineFacet((_host, self) => {
	pageHold(self, StatusBar);
});
