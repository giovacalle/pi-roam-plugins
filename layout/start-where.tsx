// Split Project, Device, and Folder controls for the Spaces start screen.

import { Tooltip } from "@earendil-works/elanor-react";
import { fromHome, type KindName, mayMake, Pi, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { messages as codingMessages, Project } from "@earendil-works/pi-roam/v1/coding";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { type LocationChoice, type LocationChoiceOrNull, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	AddThing,
	CheckIcon,
	ComputerIcon,
	FolderIcon,
	FolderOpenIcon,
	KeyboardArrowDownIcon,
	Menu,
	useHeld,
	useKindIcon,
	useMessages,
	useNames,
	useRolePlaces,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useOpenCommandMenu } from "@earendil-works/pi-roam/v1/web/commands";
import type { MachinesHold } from "@earendil-works/pi-roam/v1/web/environments";
import { LocationPage, type LocationPreset } from "@earendil-works/pi-roam/v1/web/sessions";
import { useId, useMemo, useRef, useState } from "react";
import styles from "./start-composer.module.css";
import { machineOfChoice, type StartMachine, sortUsableMachines } from "./start-where-logic.ts";

const INFO = ["info"] as const;
const MAKES = ["makes"] as const;
const READ_HOME = ["home"] as const;
const MAKES_SESSION = { makes: SessionWorkspace } as const;
const MAKE_PROJECT = { kind: Project.name } as const;

/** Compact Project selector with its own menu: "No project", the projects, and "New project…". */
export function ProjectMenu({
	root,
	value,
	onPick,
	placeholder,
}: {
	readonly root: WorkspaceId;
	readonly value: WorkspaceId;
	readonly onPick: (place: WorkspaceId) => void;
	readonly placeholder?: string;
}) {
	const { t } = useMessages(codingMessages);
	const names = useNames();
	const iconOf = useKindIcon();
	const held = useWorkspace(value, INFO);
	const chosen = held.kind === "ready" ? held.held.data.info : undefined;
	const [makingProject, setMakingProject] = useState(false);
	const toSheet = useRef(false);

	const isGlobal = chosen?.kind === Pi.name;
	const label =
		placeholder !== undefined
			? placeholder
			: chosen === undefined
				? held.kind === "unavailable"
					? t("notAvailable")
					: held.kind === "failed"
						? held.error
						: t("noProject")
				: isGlobal
					? t("noProject")
					: names.place(chosen.kind, chosen.name);
	const TriggerIcon = chosen !== undefined && !isGlobal ? iconOf(chosen.kind) : FolderIcon;

	return (
		<>
			<Menu.Root>
				<Menu.Trigger
					render={
						<button
							aria-label={`Project: ${label}`}
							className={styles.selector}
							data-roam-start-project={value}
							title={label}
							type="button"
						/>
					}
				>
					<TriggerIcon aria-hidden="true" className={styles.selectorIcon} />
					<span className={styles.selectorLabel}>{label}</span>
					<KeyboardArrowDownIcon aria-hidden="true" className={styles.selectorChevron} />
				</Menu.Trigger>
				<Menu.Portal>
					<Menu.Positioner align="start" sideOffset={4}>
						<Menu.Popup
							className={styles.menuPopup}
							data-roam-start-project-menu=""
							finalFocus={(closeType) => {
								const back = !toSheet.current && (closeType === "keyboard" || closeType === "");
								toSheet.current = false;
								return back;
							}}
						>
							<ProjectMenuItems
								onNewProject={() => {
									toSheet.current = true;
									setMakingProject(true);
								}}
								onPick={onPick}
								root={root}
								value={value}
							/>
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
			{makingProject ? (
				<AddThing
					onAdded={(added) => {
						setMakingProject(false);
						if (added.kind === "workspace") onPick(added.workspace);
					}}
					onClose={() => setMakingProject(false)}
					start={MAKE_PROJECT}
					workspace={root}
				/>
			) : null}
		</>
	);
}

type PlaceOption = {
	readonly workspace: WorkspaceId;
	readonly kind: KindName;
	readonly name: string;
	readonly hint: string;
};

/** Held only while the Project menu is open. */
function ProjectMenuItems({
	root,
	value,
	onPick,
	onNewProject,
}: {
	readonly root: WorkspaceId;
	readonly value: WorkspaceId;
	readonly onPick: (place: WorkspaceId) => void;
	readonly onNewProject: () => void;
}) {
	const { t } = useMessages(codingMessages);
	const names = useNames();
	const iconOf = useKindIcon();
	const held = useRolePlaces(root, MAKES_SESSION);
	const top = useWorkspace(root, MAKES);
	const canNewProject = top.kind === "ready" && mayMake(top.held.data.makes, Project);
	const noProject = t("noProject");

	const options = useMemo((): readonly PlaceOption[] | undefined => {
		if (held.kind !== "ready") return undefined;
		const mapped = held.rows.map((row): PlaceOption => {
			const path = row.path
				.slice(1, -1)
				.map((step) => step.name)
				.join(" › ");
			const name = names.place(row.kind, row.name);
			if (row.kind === Pi.name) {
				return { workspace: row.workspace, kind: row.kind, name: noProject, hint: "" };
			}
			return { workspace: row.workspace, kind: row.kind, name, hint: path };
		});
		const rank = (item: PlaceOption) => (item.kind === Pi.name ? 0 : 1);
		return mapped.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
	}, [held, names, noProject]);

	return (
		<Menu.Group>
			<Menu.GroupLabel>Project</Menu.GroupLabel>
			{held.kind === "loading" ? <Menu.Item disabled>Loading…</Menu.Item> : null}
			{held.kind === "unavailable" ? <Menu.Item disabled>{t("notAvailable")}</Menu.Item> : null}
			{held.kind === "failed" ? <Menu.Item disabled>{held.error}</Menu.Item> : null}
			{options?.map((option) => {
				const selected = option.workspace === value;
				const Icon = option.kind === Pi.name ? FolderIcon : iconOf(option.kind);
				return (
					<Menu.Item
						closeOnClick
						data-roam-project-option={option.workspace}
						endAdornment={option.hint === "" ? undefined : <span className={styles.menuHint}>{option.hint}</span>}
						icon={selected ? <CheckIcon /> : <Icon />}
						key={option.workspace}
						onClick={() => onPick(option.workspace)}
					>
						{option.name}
					</Menu.Item>
				);
			})}
			{canNewProject ? (
				<>
					<Menu.Separator />
					<Menu.Item closeOnClick data-roam-new-project="" icon={<AddIcon />} onClick={onNewProject}>
						{t("newProject")}
					</Menu.Item>
				</>
			) : null}
		</Menu.Group>
	);
}

/** Compact Device selector with its own menu: usable machines, with offline ones clearly marked and disabled. */
export function DeviceMenu({
	device,
	machines,
	machinesHold,
	shownLocation,
	onPick,
}: {
	readonly device: MachineId | undefined;
	readonly machines: readonly StartMachine[] | undefined;
	readonly machinesHold: MachinesHold;
	readonly shownLocation: LocationChoiceOrNull | undefined;
	readonly onPick: (machine: MachineId) => void;
}) {
	const currentMachine = shownLocation === undefined ? undefined : machineOfChoice(shownLocation, device);
	const currentRow =
		currentMachine === undefined || machines === undefined
			? undefined
			: machines.find((row) => row.machine === currentMachine);
	const usable = useMemo(
		() => (machines === undefined ? [] : sortUsableMachines(machines, device)),
		[machines, device],
	);

	const offline = currentRow?.status === "unavailable";
	const unusable = currentRow !== undefined && currentRow.access !== "use";
	const missing = currentMachine !== undefined && machines !== undefined && currentRow === undefined;
	const flagged = offline || unusable || missing;
	const label =
		currentRow !== undefined
			? currentRow.name
			: missing
				? "Unavailable device"
				: shownLocation === null
					? "This device"
					: "Loading…";
	const ariaLabel = offline
		? `Device: ${label} (offline)`
		: unusable
			? `Device: ${label} (no access)`
			: `Device: ${label}`;

	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<button
						aria-label={ariaLabel}
						className={styles.selector}
						data-offline={flagged ? "" : undefined}
						data-roam-start-device={currentMachine ?? ""}
						title={ariaLabel}
						type="button"
					/>
				}
			>
				<ComputerIcon aria-hidden="true" className={styles.selectorIcon} />
				<span className={styles.selectorLabel}>{label}</span>
				{offline ? <span className={styles.offlineBadge}>Offline</span> : null}
				<KeyboardArrowDownIcon aria-hidden="true" className={styles.selectorChevron} />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={4}>
					<Menu.Popup className={styles.menuPopup} data-roam-start-device-menu="">
						<Menu.Group>
							<Menu.GroupLabel>Device</Menu.GroupLabel>
							{machinesHold.kind === "loading" ? <Menu.Item disabled>Loading…</Menu.Item> : null}
							{machinesHold.kind === "unavailable" ? (
								<Menu.Item disabled>{machinesHold.why ?? "Not available"}</Menu.Item>
							) : null}
							{machinesHold.kind === "failed" ? <Menu.Item disabled>{machinesHold.error}</Menu.Item> : null}
							{machinesHold.kind === "ready" && usable.length === 0 ? (
								<Menu.Item disabled>No usable devices</Menu.Item>
							) : null}
							{usable.map((row) => {
								const selected = row.machine === currentMachine;
								const isOffline = row.status === "unavailable";
								return (
									<Menu.Item
										aria-label={isOffline ? `${row.name}, offline` : row.name}
										closeOnClick={!isOffline}
										data-offline={isOffline ? "" : undefined}
										data-roam-device-option={row.machine}
										disabled={isOffline}
										endAdornment={isOffline ? <span className={styles.menuHint}>Offline</span> : undefined}
										icon={selected ? <CheckIcon /> : <ComputerIcon />}
										key={row.machine}
										onClick={isOffline ? undefined : () => onPick(row.machine)}
									>
										{row.name}
									</Menu.Item>
								);
							})}
						</Menu.Group>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

/** Specific-folder trigger: opens the built-in `LocationPage` pre-scoped to the current device and project preset. */
export function FolderControl({
	workspace,
	shownLocation,
	isDefault,
	preset,
	onLocation,
}: {
	readonly workspace: WorkspaceId;
	readonly shownLocation: LocationChoiceOrNull | undefined;
	readonly isDefault: boolean;
	readonly preset: LocationPreset | undefined;
	readonly onLocation: (choice: LocationChoice) => void;
}) {
	const { t } = useMessages(codingMessages);
	const open = useOpenCommandMenu();
	const described = useId();
	const folderLocation = shownLocation?.kind === "folder" ? shownLocation.location : undefined;
	const shortFolder = useShortFolder(workspace, folderLocation);

	if (shownLocation === undefined) return null;

	const isScratch = folderLocation === undefined;
	const label = shortFolder ?? "Folder";
	const tip = isScratch ? "New scratch folder (click to choose a specific folder)" : folderLocation.folder;
	const ariaLabel = isScratch ? "Choose a specific folder" : `Folder: ${label}. Change folder`;

	if (open === undefined) {
		if (isScratch) return null;
		return (
			<span className={styles.folderRead} data-roam-start-folder="" title={folderLocation.folder}>
				<FolderOpenIcon aria-hidden="true" className={styles.folderIcon} />
				<span className={styles.selectorLabel}>{label}</span>
			</span>
		);
	}

	const press = () =>
		open({
			title: t("changeFolder"),
			page: <LocationPage onChange={onLocation} preset={preset} value={shownLocation} workspace={workspace} />,
		});

	return (
		<>
			<Tooltip.Root>
				<Tooltip.Trigger
					render={
						<button
							aria-describedby={described}
							aria-label={ariaLabel}
							className={styles.folderBtn}
							data-default={!isScratch && isDefault ? "" : undefined}
							data-roam-start-folder=""
							data-scratch={isScratch ? "" : undefined}
							onClick={press}
							type="button"
						/>
					}
				>
					<FolderOpenIcon aria-hidden="true" className={styles.folderIcon} />
					<span className={styles.selectorLabel}>{label}</span>
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Positioner>
						<Tooltip.Popup>
							<bdi dir="ltr">{tip}</bdi>
						</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
			<span hidden id={described}>
				{tip}
			</span>
		</>
	);
}

/** Shortens `location.folder` to `~` / `~/…` when the machine's home is known via `Files`. */
function useShortFolder(workspace: WorkspaceId, location: Location | undefined): string | undefined {
	const hold = useHeld(
		Files,
		location === undefined ? undefined : { workspace, machine: location.machine },
		READ_HOME,
	);
	const read = hold.kind === "ready" ? hold.held.data.home : undefined;
	const home = read?.kind === "found" ? read.home : undefined;
	if (location === undefined) return undefined;
	return (home === undefined ? undefined : fromHome(location.folder, home)) ?? location.folder;
}
