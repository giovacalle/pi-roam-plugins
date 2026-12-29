// Shared live context helpers for the plugin's custom title bars: reads the current route, located place or
// session name, and live machine/folder chip from Pi Roam's public web contracts.

import { PI_WORKSPACE, Pi, type SessionId, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { HomeApp } from "@earendil-works/pi-roam/v1/home";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ComputerIcon,
	homePath,
	redirect,
	useLocate,
	useNames,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import { useConversationLocation, useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useLayoutEffect } from "react";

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
	readonly session: SessionId | undefined;
	readonly workspace: WorkspaceId | undefined;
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
				session: undefined,
				workspace: piId,
				place: piId,
			};
		}
		if (app === HomeApp || app === undefined) {
			return {
				appLabel: "Home",
				parentLabel: undefined,
				currentLabel: "Overview",
				isSession: false,
				session: undefined,
				workspace: piId,
				place: piId,
			};
		}
		return {
			appLabel: app,
			parentLabel: undefined,
			currentLabel: "Home",
			isSession: false,
			session: undefined,
			workspace: piId,
			place: piId,
		};
	}

	if (target === undefined) {
		return {
			appLabel: "Pi Roam",
			parentLabel: undefined,
			currentLabel: "Page",
			isSession: false,
			session: undefined,
			workspace: piId,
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
			session: undefined,
			workspace: target.workspace,
			place: piId,
		};
	}

	const { path } = located;
	const isSession = located.placement === "workspace" && located.row.kind === SessionWorkspace.name;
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
		session: isSession ? sessionOf(target.workspace) : undefined,
		workspace: target.workspace,
		place: path.findLast((row) => row.kind !== SessionWorkspace.name)?.workspace,
	};
}

/** Remote-only machine warning chip: renders nothing on "This device", and shows a warning with tooltip elsewhere. */
export function MachineChip({
	session,
	workspace,
	className,
	dotClassName,
	folderClassName,
}: {
	readonly session: SessionId | undefined;
	readonly workspace: WorkspaceId | undefined;
	readonly className: string;
	readonly dotClassName?: string;
	readonly folderClassName?: string;
}) {
	if (session !== undefined) {
		return (
			<SessionMachineChip
				className={className}
				dotClassName={dotClassName}
				folderClassName={folderClassName}
				session={session}
			/>
		);
	}
	if (workspace !== undefined) {
		return (
			<WorkspaceMachineChip
				className={className}
				dotClassName={dotClassName}
				folderClassName={folderClassName}
				workspace={workspace}
			/>
		);
	}
	return null;
}

function SessionMachineChip({
	session,
	className,
	dotClassName,
	folderClassName,
}: {
	readonly session: SessionId;
	readonly className: string;
	readonly dotClassName?: string;
	readonly folderClassName?: string;
}) {
	const where = useConversationLocation(session, undefined);
	const machines = useMachines(session);
	const devices = useThings(session, { kind: ThisDevice });
	if (where.kind !== "ready" || machines.kind !== "ready" || devices.kind !== "ready") return null;
	const chosen = where.chosen;
	if (chosen === null) return null;
	const isLocal = devices.rows.some((row) => row.thing === chosen.machine);
	const machineName = machines.rows.find((row) => row.machine === chosen.machine)?.name;
	if (isLocal || machineName === "This device") return null;
	return (
		<RemoteMachineBadge
			className={className}
			dotClassName={dotClassName}
			folder={chosen.folder}
			folderClassName={folderClassName}
			machine={machineName ?? chosen.machine}
		/>
	);
}

function WorkspaceMachineChip({
	workspace,
	className,
	dotClassName,
	folderClassName,
}: {
	readonly workspace: WorkspaceId;
	readonly className: string;
	readonly dotClassName?: string;
	readonly folderClassName?: string;
}) {
	const defaults = useNearestDefaults(workspace);
	const machines = useMachines(workspace);
	const devices = useThings(workspace, { kind: ThisDevice });
	if (defaults.kind !== "ready" || machines.kind !== "ready" || devices.kind !== "ready") return null;
	const location = defaults.defaults?.location ?? null;
	if (location === null) return null;
	const machineId = location.kind === "folder" ? location.location.machine : location.machine;
	const folder = location.kind === "folder" ? location.location.folder : undefined;
	const isLocal = devices.rows.some((row) => row.thing === machineId);
	const machineName = machines.rows.find((row) => row.machine === machineId)?.name;
	if (isLocal || machineName === "This device") return null;
	return (
		<RemoteMachineBadge
			className={className}
			dotClassName={dotClassName}
			folder={folder}
			folderClassName={folderClassName}
			machine={machineName ?? machineId}
		/>
	);
}

function RemoteMachineBadge({
	machine,
	folder,
	className,
	dotClassName,
	folderClassName,
}: {
	readonly machine: string;
	readonly folder: string | undefined;
	readonly className: string;
	readonly dotClassName?: string;
	readonly folderClassName?: string;
}) {
	const shortFolder = folder ? shortenFolder(folder) : undefined;
	const tooltip = folder
		? `Remote machine where tools run: ${machine} (${folder})`
		: `Remote machine where tools run: ${machine}`;
	return (
		<span className={className} data-roam-machine-chip="" title={tooltip}>
			{dotClassName ? <span aria-hidden="true" className={dotClassName} /> : <ComputerIcon />}
			<span>{machine}</span>
			{shortFolder ? <span className={folderClassName}>{shortFolder}</span> : null}
		</span>
	);
}

function shortenFolder(folder: string): string {
	const parts = folder.split("/").filter(Boolean);
	if (parts.length <= 2) return folder;
	return `…/${parts.slice(-2).join("/")}`;
}
