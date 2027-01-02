// Variant B ("spaces layout"): calm dark graphite desktop shell themed after Herdr's "pilot" layout.
// Replaces `TitleBarView`, `RailView`, `RailFootView`, `PaneLayout`, Home's `Hero`, and `ShowAround`, plus applies a
// scoped Herdr-pilot palette, narrow sidebar with Inbox / Working / Away session tabs, and start-screen tour suppression via `pageHold`.

import { Layout, Sidebar } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp, messages as codingMessages } from "@earendil-works/pi-roam/v1/coding";
import {
	AddIcon,
	type Command,
	DockToRightIcon,
	homePath,
	navigate,
	useCommandKeys,
} from "@earendil-works/pi-roam/v1/web";
import type { TitleBarViewProps } from "@earendil-works/pi-roam/v1/web/chrome";
import type { RailFootModel, RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import type { HeroProps } from "@earendil-works/pi-roam/v1/web/home";
import type { PaneLayoutProps } from "@earendil-works/pi-roam/v1/web/layout";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { setSpacesRailRoot, useActiveLocation } from "./chrome-context.tsx";
import { CustomPaneGrid } from "./pane-grid.tsx";
import { SessionTabs } from "./session-tabs.tsx";
import { OPEN_OVERLAY, shouldLeaveSession, shouldLeaveSessionOnKey } from "./sidebar-deselect.ts";
import styles from "./spaces.module.css";

/** The coding app's own New session command, named here by its id: its contract doesn't export it. */
const NewSession: Command = { id: "pi.coding.new-session", title: codingMessages.message("newSession") };
/** The coding app's own sidebar commands, by id for the same reason. */
const ShowSidebar: Command = { id: "pi.coding.show-sidebar", title: codingMessages.message("showSidebar") };
const HideSidebar: Command = { id: "pi.coding.hide-sidebar", title: codingMessages.message("hideSidebar") };

/** The page items this bar shows at its end, in order: the plugins' panel buttons (`bottom-terminals`). */
const BAR_END_ITEMS: readonly string[] = ["pi-roam-bottom-terminals.toggle"];

/** The title bar's place for the sidebar button, which only the rail's foot can draw: the sidebar's state is there. */
const toggleSlot = {
	element: null as HTMLElement | null,
	listeners: new Set<() => void>(),
	set: (element: HTMLElement | null) => {
		toggleSlot.element = element;
		for (const listener of toggleSlot.listeners) listener();
	},
	get: () => toggleSlot.element,
	subscribe: (listener: () => void) => {
		toggleSlot.listeners.add(listener);
		return () => {
			toggleSlot.listeners.delete(listener);
		};
	},
};

/** Sets `data-roam-layout="spaces"` on `<html>` while Variant B is active, cleaning up on unmount. */
export function SpacesThemeHold() {
	useLayoutEffect(() => {
		document.documentElement.dataset.roamLayout = "spaces";
		return () => {
			if (document.documentElement.dataset.roamLayout === "spaces") {
				delete document.documentElement.dataset.roamLayout;
			}
		};
	}, []);
	return null;
}

/** Suppresses the `ShowAround` component token wherever rendered through `useComponent` in the spaces variant. */
export function SpacesNoShowAround() {
	return null;
}

/** Minimal dark title strip in the native title bar: the sidebar and new session buttons, the panel buttons at its end. */
export function SpacesTitleBar({ form, items }: TitleBarViewProps) {
	const active = useActiveLocation();
	const end = BAR_END_ITEMS.flatMap((id) => items.filter((item) => item.id === id));

	return (
		<Layout.Header data-roam-spaces-bar="" data-title-bar="" data-top-bar={form}>
			<div className={styles.bar}>
				<span className={styles.toggleSlot} ref={toggleSlot.set} />
				<NewSessionButton place={active.place} />
				{end.length === 0 ? null : (
					<span className={styles.barEnd}>
						{end.map((item, index) => (
							<span key={item.id ?? `end-${index}`}>{item.node}</span>
						))}
					</span>
				)}
			</div>
		</Layout.Header>
	);
}

/** The new chat button beside the app's own Pi switcher; its tooltip says the keys the command has now. */
function NewSessionButton({ place }: { readonly place: WorkspaceId | undefined }) {
	const keys = useCommandKeys(NewSession);
	return (
		<button
			aria-label="New session"
			className={styles.newBtn}
			data-roam-new-session=""
			onClick={() => navigate(homePath(place === undefined ? [] : ["~new", place], CodingApp))}
			title={keys === null ? "New session" : `New session (${keys})`}
			type="button"
		>
			<AddIcon />
		</button>
	);
}

/** Narrow left rail: every session under the Inbox / Working / Away tabs. */
export function SpacesRailView({ model }: { readonly model: RailModel }) {
	const active = useActiveLocation();
	const railRef = useRef<HTMLElement>(null);
	const onSidebarClick = useEffectEvent((event: MouseEvent, container: Element, popupWasOpen: boolean) => {
		if (popupWasOpen || document.querySelector(OPEN_OVERLAY) !== null) return;
		const hasSelection = window.getSelection()?.type === "Range";
		if (shouldLeaveSession(event, container, active.isSession, hasSelection)) {
			navigate(homePath([], CodingApp));
		}
	});
	const onEscapeKey = useEffectEvent((event: KeyboardEvent, overlayWasOpen: boolean) => {
		const overlayOpen = overlayWasOpen || document.querySelector(OPEN_OVERLAY) !== null;
		if (shouldLeaveSessionOnKey(event, active.isSession, overlayOpen)) {
			event.preventDefault();
			navigate(homePath([], CodingApp));
		}
	});
	useLayoutEffect(() => {
		setSpacesRailRoot(model.root);
		return () => setSpacesRailRoot(undefined);
	}, [model.root]);
	// Listen on the enclosing sidebar/drawer rather than only `<nav>`, so empty space below a short list counts too.
	useEffect(() => {
		const rail = railRef.current;
		if (rail === null) return;
		const container = rail.closest("[data-coding-sidebar], [data-coding-drawer]") ?? rail;
		let popupOpenAtDown = false;
		let overlayOpenAtKeyDown = false;
		const onPointerDown = () => {
			popupOpenAtDown = document.querySelector(OPEN_OVERLAY) !== null;
		};
		const onClick = (event: Event) => {
			const dismissed = popupOpenAtDown;
			popupOpenAtDown = false;
			if (event instanceof MouseEvent) onSidebarClick(event, container, dismissed);
		};
		// Capture open overlays before their own Escape handlers dismiss them, then leave only on unhandled Escape.
		const onKeyDownCapture = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				overlayOpenAtKeyDown = document.querySelector(OPEN_OVERLAY) !== null;
			}
		};
		const onKeyDown = (event: KeyboardEvent) => {
			const overlayWasOpen = overlayOpenAtKeyDown;
			overlayOpenAtKeyDown = false;
			onEscapeKey(event, overlayWasOpen);
		};
		window.addEventListener("pointerdown", onPointerDown, true);
		container.addEventListener("click", onClick);
		window.addEventListener("keydown", onKeyDownCapture, true);
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("pointerdown", onPointerDown, true);
			container.removeEventListener("click", onClick);
			window.removeEventListener("keydown", onKeyDownCapture, true);
			window.removeEventListener("keydown", onKeyDown);
		};
	}, []);
	return (
		<nav aria-label="Sessions" className={styles.rail} data-roam-spaces-rail="" ref={railRef}>
			<SessionTabs model={model} />
		</nav>
	);
}

/** No footer: only its sidebar button, drawn in the title bar so it stays when the sidebar is hidden whole. */
export function SpacesRailFootView({ model }: { readonly model: RailFootModel }) {
	const slot = useSyncExternalStore(toggleSlot.subscribe, toggleSlot.get);
	const { frame } = model;
	const collapsed = frame.kind === "sidebar" && frame.collapsed;
	const keys = useCommandKeys(collapsed ? ShowSidebar : HideSidebar);
	const trigger = useRef<HTMLButtonElement>(null);
	// The message box makes Cmd+B bold before the app's own keys see it: while Cmd+B is the sidebar's key, take it first.
	const takesBold = keys === "⌘B";
	useEffect(() => {
		if (!takesBold) return;
		const pressed = (event: KeyboardEvent) => {
			if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.key.toLowerCase() !== "b")
				return;
			if (trigger.current === null) return;
			event.preventDefault();
			event.stopPropagation();
			if (!event.repeat) trigger.current.click();
		};
		window.addEventListener("keydown", pressed, true);
		return () => window.removeEventListener("keydown", pressed, true);
	}, [takesBold]);
	if (slot === null || frame.kind !== "sidebar") return null;
	const label = collapsed ? "Show sidebar" : "Hide sidebar";
	return createPortal(
		<Sidebar.Trigger
			aria-expanded={!collapsed}
			aria-label={label}
			// biome-ignore lint/a11y/useValidAriaValues: drop Elanor's toggle state; aria-expanded says it.
			aria-pressed={undefined}
			className={styles.newBtn}
			data-roam-sidebar-toggle=""
			ref={trigger}
			title={keys === null ? label : `${label} (${keys})`}
		>
			<DockToRightIcon aria-hidden="true" />
		</Sidebar.Trigger>,
		slot,
	);
}

/** Framed dark graphite pane stage with pill tab strip above the pane area. */
export function SpacesPaneLayout(props: PaneLayoutProps) {
	return <CustomPaneGrid classes={styles} props={props} variant="spaces" />;
}

/** Custom compact hero for Home under the Spaces layout variant. */
export function SpacesHero({ heroRef }: HeroProps) {
	return (
		<header className={styles.hero} data-home-hero="" ref={heroRef}>
			<div>
				<h1 className={styles.heroTitle}>Pi Roam · Spaces</h1>
				<p className={styles.heroSub}>Custom desktop shell — Herdr pilot palette, spaces rail, framed panes</p>
			</div>
			<span className={styles.heroChip}>VARIANT B</span>
		</header>
	);
}
