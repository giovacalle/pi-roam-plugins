// Spaces replacement for `StartComposer` (`/v1/web/coding`): splits the start screen's single "Work without a
// project" pill into separate Project and Device selectors plus a Folder trigger (`start-where.tsx`), while
// reusing the public `Composer`, `AttachDrop`, `TranscriptColumn`, `LocationPage`, and model pickers intact.

import { Heading, Text } from "@earendil-works/elanor-react";
import {
	awaitWithContext,
	type Context,
	type Makes,
	mayMake,
	PI_WORKSPACE,
	Pi,
	type RolePlaceRow,
	sessionOf,
	type Workspace,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { messages as codingMessages } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import type { Location, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	type LocationChoice,
	type LocationChoiceOrNull,
	type SendPart,
	SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions";
import {
	CloseIcon,
	ErrorLine,
	type Held,
	type Hold,
	PiMark,
	useLinks,
	useMessages,
	useNames,
	useRolePlaces,
	useThings,
	useWatch,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import type { StartComposerProps } from "@earendil-works/pi-roam/v1/web/coding";
import { type MachinesHold, useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import {
	firstOffered,
	ModelCommands,
	ModelPicker,
	type SessionModelsHold,
	useSessionModels,
} from "@earendil-works/pi-roam/v1/web/providers";
import {
	FirstLogin,
	LocationCommand,
	type LocationPreset,
	MakeDefaultCommand,
	type NearestDefaults,
	useNearestDefaults,
} from "@earendil-works/pi-roam/v1/web/sessions";
import {
	AttachDrop,
	Composer,
	type ComposerHandle,
	type HandOver,
	type SendHow,
	TranscriptColumn,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSpacesRailRoot } from "./chrome-context.tsx";
import styles from "./start-composer.module.css";
import { DeviceMenu, FolderControl, ProjectMenu } from "./start-where.tsx";
import {
	explicitStartLocation,
	type MachineValidation,
	pickDeviceChoice,
	sameChoice,
	validateStartMachine,
} from "./start-where-logic.ts";

type MakeTick = NonNullable<Held<typeof Workspace, readonly []>["can"]["make"]>;

type StartState =
	| { readonly kind: "waiting" }
	| { readonly kind: "refused"; readonly why: "role" | "error"; readonly error: string }
	| {
			readonly kind: "ready";
			readonly where: WorkspaceId;
			readonly make: MakeTick;
			readonly model: ModelChoice | null;
			readonly location: LocationChoice | null | undefined;
			readonly private: boolean;
	  };

const NO_READ = [] as const;
const INFO = ["info"] as const;
const DEVICE = { kind: ThisDevice } as const;
const MAKES_SESSION = { makes: SessionWorkspace } as const;
const ANY_PLACE = {} as const;
const WAITING: StartState = { kind: "waiting" };
const BEFORE_MOUNT = new AbortController();

/** Spaces replacement for `StartComposer`, keyed by `place` so navigating to another start place resets state. */
export function SpacesStartComposer(props: StartComposerProps) {
	return <StartComposerAt key={props.place} {...props} />;
}

function StartComposerAt({ place, onStarted }: StartComposerProps) {
	const { t } = useMessages(codingMessages);
	const names = useNames();
	const railRoot = useSpacesRailRoot();
	const pi = useWorkspace(railRoot === undefined ? PI_WORKSPACE : undefined, INFO);
	const root = railRoot ?? (pi.kind === "ready" ? pi.held.data.info.workspace : place);

	const [where, setWhere] = useState(place);
	const held = useWorkspace(where, NO_READ);
	const whereInfoHold = useWorkspace(where, INFO);
	const makes = useWatch(held.kind === "ready" ? held.held.can.present?.makes : undefined);
	const offered = useSessionModels(where, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const nearest = useNearestDefaults(where);
	const defaults = nearest.kind === "ready" ? nearest.defaults : undefined;
	const machinesHold = useMachines(where);
	const machines = machinesHold.kind === "ready" ? machinesHold.rows : undefined;
	const devices = useThings(where, DEVICE);
	const device = devices.kind === "ready" ? (devices.rows[0]?.thing as MachineId | undefined) : undefined;

	const [model, setModel] = useState<ModelChoice | null | undefined>(undefined);
	const shownModel = model === undefined ? (defaults?.model ?? firstOffered(models)) : model;
	const [picked, setPicked] = useState<{ readonly at: WorkspaceId; readonly location: LocationChoice }>();
	const location = picked?.at === where ? picked.location : undefined;
	const [askedModel, setAskedModel] = useState(false);

	const screen = useScreen();
	const rootRef = useRef<HTMLDivElement>(null);
	const composer = useRef<ComposerHandle>(null);

	const defaultLocation: LocationChoiceOrNull = defaults?.location ?? null;
	const shownLocation: LocationChoiceOrNull | undefined =
		location !== undefined ? location : nearest.kind === "ready" ? defaultLocation : undefined;
	const shownFolder: Location | null | undefined =
		shownLocation?.kind === "folder" ? shownLocation.location : shownLocation === undefined ? undefined : null;
	const isPickedLocation =
		shownLocation !== undefined && location !== undefined && !sameChoice(location, defaultLocation, device);

	const machineCheck = validateStartMachine(shownLocation, device, machines);
	const explicitLocation = explicitStartLocation(shownLocation, device);

	const start = startState(held, makes, nearest, offered, machinesHold, machineCheck, t("cantStartHere"), {
		where,
		model: shownModel,
		location: explicitLocation,
	});
	const whenKnown = useWhenKnown(start.kind === "waiting" ? undefined : start);

	const send = async (_parts: readonly SendPart[], _how: SendHow, context: Context, handOver?: HandOver) => {
		const askedWhere = where;
		const askedLocation = explicitLocation;
		const closing = screen.current.signal;
		const known = await whenKnown(withAbortSignal(closing, context)).catch((error: unknown) => {
			throw closing.aborted ? new Error(t("startClosed")) : error;
		});
		if (known.kind === "refused") throw new Error(known.error);
		if (known.where !== askedWhere) throw new Error(t("cantStartHere"));
		if (askedLocation !== undefined && !sameChoice(known.location ?? null, askedLocation, device)) {
			throw new Error("The selected device or folder changed. Try sending again.");
		}
		if (known.model === null) {
			setAskedModel(true);
			throw new Error(t("chooseModelFirst"));
		}
		const { workspace } = await known.make.makeWorkspace(
			{
				kind: SessionWorkspace.name,
				name: t("sessionName"),
				input: {
					model: known.model,
					...(known.private ? { shared: false } : {}),
					...(known.location === undefined ? {} : { location: known.location }),
					nameFromFirstMessage: true,
				},
			},
			context,
		);
		const session = sessionOf(workspace);
		handOver?.(session);
		if (closing.aborted) return;
		if (onStarted !== undefined) {
			onStarted(session);
			return;
		}
		if (document.activeElement instanceof HTMLElement && rootRef.current?.contains(document.activeElement)) {
			document.activeElement.blur();
		}
	};

	const onPickProject = useCallback(
		(nextPlace: WorkspaceId) => {
			if (nextPlace === where) return;
			setWhere(nextPlace);
			setPicked(undefined);
		},
		[where],
	);

	const onPickDevice = useCallback(
		(targetMachine: MachineId) => {
			const next = pickDeviceChoice(targetMachine, shownLocation, defaultLocation, device);
			if (next.kind === "keep") return;
			if (next.kind === "default") {
				setPicked(undefined);
				return;
			}
			setPicked({ at: where, location: next.location });
		},
		[where, shownLocation, defaultLocation, device],
	);

	const onLocation = useCallback(
		(choice: LocationChoice) => {
			setPicked({ at: where, location: choice });
		},
		[where],
	);

	const onDefaultLocation = useCallback(() => setPicked(undefined), []);

	const whereInfo = whereInfoHold.kind === "ready" ? whereInfoHold.held.data.info : undefined;
	const isProject = whereInfo !== undefined && whereInfo.kind !== Pi.name;
	const preset: LocationPreset | undefined = useMemo(
		() =>
			!isProject || shownLocation === undefined
				? undefined
				: {
						title: codingMessages.message("projectFolder", names.place(whereInfo.kind, whereInfo.name)),
						value: defaultLocation,
						onPick: onDefaultLocation,
					},
		[isProject, shownLocation, whereInfo, names, defaultLocation, onDefaultLocation],
	);

	const canReset = where !== root || isPickedLocation;
	const onReset = canReset
		? () => {
				setWhere(root);
				setPicked(undefined);
			}
		: undefined;

	const footer = useMemo(
		() => (
			<ModelPicker addProvidersAt={where} models={models} onChange={setModel} value={shownModel} variant="ghost" />
		),
		[where, models, shownModel],
	);
	const writes = useMemo(() => ({ workspace: where }), [where]);

	if (start.kind === "refused" && start.why === "role") {
		return (
			<TranscriptColumn>
				<NoStart onPickProject={onPickProject} root={root} where={where} />
			</TranscriptColumn>
		);
	}

	return (
		<AttachDrop to={composer}>
			<TranscriptColumn>
				<div className={styles.startComposer} data-coding-start-composer={place} ref={rootRef}>
					<ModelCommands models={models} onChange={setModel} value={shownModel ?? null} />
					<MakeDefaultCommand models={models} value={shownModel} workspace={where} />
					{shownLocation === undefined ? null : (
						<LocationCommand
							kind="start"
							onChange={onLocation}
							preset={preset}
							value={shownLocation}
							workspace={where}
						/>
					)}
					<div className={styles.startHead}>
						<PiMark size={52} />
						<Heading level={2}>{t("whatToDo")}</Heading>
						<fieldset aria-label="Session target" className={styles.controls} data-roam-start-controls="">
							<ProjectMenu onPick={onPickProject} root={root} value={where} />
							<DeviceMenu
								device={device}
								machines={machines}
								machinesHold={machinesHold}
								onPick={onPickDevice}
								shownLocation={shownLocation}
							/>
							<FolderControl
								isDefault={!isPickedLocation}
								onLocation={onLocation}
								preset={preset}
								shownLocation={shownLocation}
								workspace={where}
							/>
							{onReset === undefined ? null : (
								<button
									aria-label={t("resetWhere")}
									className={styles.resetBtn}
									data-roam-start-reset=""
									onClick={onReset}
									title={t("resetWhere")}
									type="button"
								>
									<CloseIcon aria-hidden="true" />
								</button>
							)}
						</fieldset>
						<ErrorLine text={start.kind === "refused" ? start.error : undefined} />
					</div>
					{askedModel ? (
						<div className={styles.startLogin} data-coding-start-login="">
							<FirstLogin workspace={where} />
						</div>
					) : null}
					<Composer
						draft={`start/${place}`}
						footer={footer}
						location={shownFolder}
						ref={composer}
						send={send}
						where={writes}
					/>
				</div>
			</TranscriptColumn>
		</AttachDrop>
	);
}

/** Fallback view when the reader's role cannot start a session at `where`. */
function NoStart({
	root,
	where,
	onPickProject,
}: {
	readonly root: WorkspaceId;
	readonly where: WorkspaceId;
	readonly onPickProject: (place: WorkspaceId) => void;
}) {
	const { t } = useMessages(codingMessages);
	const places = useRolePlaces(root, MAKES_SESSION);
	const elsewhere = places.kind === "ready" && places.rows.length > 0;
	const nowhere = places.kind === "ready" && places.rows.length === 0;
	const shared = useRolePlaces(root, ANY_PLACE);
	const first = nowhere && where === root && shared.kind === "ready" ? firstPlace(shared.rows, root) : undefined;
	const links = useLinks();
	useEffect(() => {
		if (first !== undefined) links.replace({ kind: "workspace", workspace: first });
	}, [first, links]);
	const going = where === root && (places.kind === "loading" || (nowhere && shared.kind === "loading"));
	if (going || first !== undefined) return null;
	return (
		<div className={styles.startComposer} data-coding-start-denied="">
			<div className={styles.startHead}>
				<PiMark size={52} />
				<Heading level={2}>{t("cantStartTitle")}</Heading>
				<Text className={styles.startWhy} render={<p />}>
					{t("cantStartWhy")}
				</Text>
				{elsewhere ? (
					<>
						<Text className={styles.startWhy} render={<p />}>
							{t("cantStartElsewhere")}
						</Text>
						<ProjectMenu onPick={onPickProject} placeholder={t("choosePlace")} root={root} value={where} />
					</>
				) : null}
			</div>
		</div>
	);
}

function firstPlace(rows: readonly RolePlaceRow[], root: WorkspaceId): WorkspaceId | undefined {
	const below = new Set(rows.filter((row) => row.workspace !== root).map((row) => row.workspace));
	let first: { readonly workspace: WorkspaceId; readonly key: string } | undefined;
	for (const row of rows) {
		if (!below.has(row.workspace)) continue;
		if (row.path.some((step) => step.workspace !== row.workspace && below.has(step.workspace))) continue;
		const key = row.path.map((step) => step.name).join(" › ");
		if (first === undefined || key.localeCompare(first.key) < 0) first = { workspace: row.workspace, key };
	}
	return first?.workspace;
}

function useScreen(): RefObject<AbortController> {
	const screen = useRef(BEFORE_MOUNT);
	useEffect(() => {
		const open = new AbortController();
		screen.current = open;
		return () => open.abort();
	}, []);
	return screen;
}

function startState(
	held: Hold<typeof Workspace, readonly []>,
	makes: Makes | undefined,
	nearest: NearestDefaults,
	offered: SessionModelsHold,
	machinesHold: MachinesHold,
	machineCheck: MachineValidation,
	cantStart: string,
	chosen: {
		readonly where: WorkspaceId;
		readonly model: ModelChoice | null;
		readonly location: LocationChoice | null | undefined;
	},
): StartState {
	switch (held.kind) {
		case "unavailable":
			return { kind: "refused", why: "role", error: held.why ?? cantStart };
		case "failed":
			return { kind: "refused", why: "error", error: held.error };
		case "loading":
			return nearest.kind === "failed" ? { kind: "refused", why: "error", error: nearest.error } : WAITING;
	}
	const { make, present } = held.held.can;
	const role: StartState = { kind: "refused", why: "role", error: cantStart };
	if (make === undefined || present === undefined) return role;
	if (makes !== undefined && !mayMake(makes, SessionWorkspace)) return role;
	if (nearest.kind === "failed") return { kind: "refused", why: "error", error: nearest.error };
	if (offered.kind === "failed") return { kind: "refused", why: "error", error: offered.error };
	if (offered.kind === "unavailable") return { kind: "refused", why: "error", error: offered.why };
	if (machinesHold.kind === "failed") return { kind: "refused", why: "error", error: machinesHold.error };
	if (machinesHold.kind === "unavailable") {
		return { kind: "refused", why: "error", error: machinesHold.why ?? cantStart };
	}
	if (
		makes === undefined ||
		nearest.kind === "loading" ||
		offered.kind === "loading" ||
		machinesHold.kind === "loading" ||
		machineCheck.kind === "loading"
	) {
		return WAITING;
	}
	if (machineCheck.kind === "offline") {
		return {
			kind: "refused",
			why: "error",
			error: `${machineCheck.name} is offline. Choose another device to start a session.`,
		};
	}
	if (machineCheck.kind === "unusable") {
		return {
			kind: "refused",
			why: "error",
			error: `You can't use ${machineCheck.name} here. Choose another device to start a session.`,
		};
	}
	if (machineCheck.kind === "missing") {
		return {
			kind: "refused",
			why: "error",
			error: "The selected device is no longer available. Choose another device to start a session.",
		};
	}
	return { kind: "ready", ...chosen, make, private: nearest.defaults?.shared === false };
}

function useWhenKnown<T>(value: T | undefined): (context: Context) => Promise<T> {
	const latest = useRef(value);
	const waiting = useRef(new Set<() => void>());
	useLayoutEffect(() => {
		latest.current = value;
		if (value !== undefined) for (const wake of [...waiting.current]) wake();
	});
	return useCallback(async (context: Context) => {
		while (latest.current === undefined) {
			const { promise, resolve } = Promise.withResolvers<void>();
			waiting.current.add(resolve);
			try {
				await awaitWithContext(promise, context);
			} finally {
				waiting.current.delete(resolve);
			}
		}
		return latest.current;
	}, []);
}
