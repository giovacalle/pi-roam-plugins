// The plugin's web facet: sets the room the other plugins leave at the window's edges, while it is on.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect } from "react";

/** Read as `var(--window-edge, 8px)`. macOS 26 rounds a window's corners by about 26px: 8px is too close to them. */
const EDGE = "12px";

export default defineFacet((_host, self) => {
	pageHold(self, WindowEdge);
});

function WindowEdge() {
	useLayoutEffect(() => {
		const { style } = document.documentElement;
		style.setProperty("--window-edge", EDGE);
		return () => {
			style.removeProperty("--window-edge");
		};
	}, []);
	return null;
}
