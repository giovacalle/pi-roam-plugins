// Shared live context helpers for the plugin's custom title bars: reads the current route, located place or
// session name from Pi Roam's public web contracts.

import { PI_WORKSPACE, Pi, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { HomeApp } from "@earendil-works/pi-roam/v1/home";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { homePath, redirect, useLocate, useNames, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { useLayoutEffect, useSyncExternalStore } from "react";

/** The active rail root published by `SpacesRailView` so `SpacesStartComposer` offers places across the whole rail. */
const railRootStore = {
	value: undefined as WorkspaceId | undefined,
	listeners: new Set<() => void>(),
	set: (next: WorkspaceId | undefined) => {
		if (railRootStore.value === next) return;
		railRootStore.value = next;
		for (const listener of railRootStore.listeners) listener();
	},
	get: () => railRootStore.value,
	subscribe: (listener: () => void) => {
		railRootStore.listeners.add(listener);
		return () => {
			railRootStore.listeners.delete(listener);
		};
	},
};

export function setSpacesRailRoot(root: WorkspaceId | undefined): void {
	railRootStore.set(root);
}

export function useSpacesRailRoot(): WorkspaceId | undefined {
	return useSyncExternalStore(railRootStore.subscribe, railRootStore.get);
}

const INFO = ["info"] as const;

/** Redirects bare home (`/`, no `?app=`) in-place to the Coding app while keeping explicit `?app=pi.home.app` intact. */
export function DefaultCodingHold() {
	const route = useRoute();
	useLayoutEffect(() => {
		if (route.kind === "home" && route.app === undefined) {
			redirect(homePath(route.piece, CodingApp));
		}
	}, [route]);
	return null;
}

export type ActiveLocationInfo = {
	readonly appLabel: string;
	readonly parentLabel: string | undefined;
	readonly currentLabel: string;
	readonly isSession: boolean;
	/** Where a new session starts from here: the project shown, or the one of the session shown. */
	readonly place: WorkspaceId | undefined;
};

/** Derives the active app, place/session title, and workspace/session ids from the current route. */
export function useActiveLocation(): ActiveLocationInfo {
	const route = useRoute();
	const names = useNames();
	const target = route.kind === "target" || route.kind === "at" ? route.target : undefined;
	const located = useLocate(target);
	const pi = useWorkspace(target === undefined ? PI_WORKSPACE : undefined, INFO);
	const piId = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;

	if (route.kind === "home") {
		const app = route.app?.app;
		if (app === CodingApp) {
			const isNew = route.piece[0] === "~new";
			return {
				appLabel: "Coding",
				parentLabel: "Global",
				currentLabel: isNew ? "New session" : "Start",
				isSession: false,
				place: piId,
			};
		}
		if (app === HomeApp || app === undefined) {
			return {
				appLabel: "Home",
				parentLabel: undefined,
				currentLabel: "Overview",
				isSession: false,
				place: piId,
			};
		}
		return {
			appLabel: app,
			parentLabel: undefined,
			currentLabel: "Home",
			isSession: false,
			place: piId,
		};
	}

	if (route.kind !== "target" && route.kind !== "at") {
		return {
			appLabel: "Pi Roam",
			parentLabel: undefined,
			currentLabel: "Page",
			isSession: false,
			place: piId,
		};
	}

	const appLabel =
		route.kind === "target" && route.face.kind === "app"
			? route.face.app === CodingApp
				? "Coding"
				: route.face.app === HomeApp
					? "Home"
					: route.face.app
			: "Pi Roam";

	if (located.kind !== "ready") {
		return {
			appLabel,
			parentLabel: undefined,
			currentLabel: "Loading…",
			isSession: false,
			place: piId,
		};
	}

	const { path } = located;
	const nonSessionPiece = route.piece[0] === "~settings" || route.piece[0] === "~inbox" || route.piece[0] === "~new";
	const isSession =
		located.placement === "workspace" &&
		located.row.kind === SessionWorkspace.name &&
		route.face.kind !== "settings" &&
		!nonSessionPiece;
	const parentRow = path.at(located.placement === "workspace" ? -2 : -1);
	const parentLabel =
		parentRow === undefined || parentRow.kind === Pi.name ? "Global" : names.place(parentRow.kind, parentRow.name);

	let currentLabel: string;
	switch (located.placement) {
		case "workspace":
			currentLabel = names.place(located.row.kind, located.row.name);
			break;
		case "people":
		case "group":
			currentLabel = located.row.name;
			break;
		default:
			currentLabel = names.thing(located.row.kind, located.row.name);
			break;
	}

	return {
		appLabel,
		parentLabel,
		currentLabel,
		isSession,
		place: path.findLast((row) => row.kind !== SessionWorkspace.name)?.workspace,
	};
}
