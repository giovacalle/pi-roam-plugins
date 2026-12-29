// The plugin's web facet: switches between Variant A ("pilot") and Variant B ("spaces") via one constant below.
// After changing `ACTIVE_VARIANT`, run `pi-roam apply` to hot-reload the running Pi Roam web app.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { Components, componentOf, pageHold } from "@earendil-works/pi-roam/v1/web";
import { HostNeedsSeparateBar, TitleBarView } from "@earendil-works/pi-roam/v1/web/chrome";
import { RailFootView, RailView, StartComposer } from "@earendil-works/pi-roam/v1/web/coding";
import { Hero } from "@earendil-works/pi-roam/v1/web/home";
import { PaneLayout } from "@earendil-works/pi-roam/v1/web/layout";
import { ShowAround } from "@earendil-works/pi-roam/v1/web/onboarding";
import { DefaultCodingHold } from "./chrome-context.tsx";
import { PilotPaneLayout, PilotThemeHold, PilotTitleBar } from "./pilot.tsx";
import {
	SpacesHero,
	SpacesNoShowAround,
	SpacesPaneLayout,
	SpacesRailFootView,
	SpacesRailView,
	SpacesThemeHold,
	SpacesTitleBar,
} from "./spaces.tsx";
import { SpacesStartComposer } from "./start-composer.tsx";

export type LayoutVariant = "pilot" | "spaces";

/**
 * Active layout variant :
 * - `"pilot"`: Variant A ("pilot chrome") — compact top bar + tighter pane grid, built-in Elanor look elsewhere.
 * - `"spaces"`: Variant B ("spaces layout") — dark-slate custom desktop shell, narrow spaces rail, framed pane stage.
 */
export const ACTIVE_VARIANT = "spaces" as LayoutVariant;

export default defineFacet((_host, self) => {
	// Keep the top bar as a dedicated full-width desktop bar across Home and Coding (instead of Coding's floating
	// `extendIntoTitleBar` row overlay).
	self.contribute(HostNeedsSeparateBar, true);
	// Open bare `/` directly in Coding while still allowing explicit `?app=pi.home.app`.
	pageHold(self, DefaultCodingHold);

	if (ACTIVE_VARIANT === "pilot") {
		pageHold(self, PilotThemeHold);
		self.contribute(Components, [
			componentOf(TitleBarView, PilotTitleBar, { replaces: true }),
			componentOf(PaneLayout, PilotPaneLayout, { replaces: true }),
		]);
		return;
	}

	pageHold(self, SpacesThemeHold);
	self.contribute(Components, [
		componentOf(TitleBarView, SpacesTitleBar, { replaces: true }),
		componentOf(RailView, SpacesRailView, { replaces: true }),
		componentOf(RailFootView, SpacesRailFootView, { replaces: true }),
		componentOf(PaneLayout, SpacesPaneLayout, { replaces: true }),
		componentOf(StartComposer, SpacesStartComposer, { replaces: true }),
		componentOf(Hero, SpacesHero, { replaces: true }),
		componentOf(ShowAround, SpacesNoShowAround, { replaces: true }),
	]);
});
