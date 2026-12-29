// Pure location and device state rules for the split Project / Device start controls.

import type { MachineAccess, MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { LocationChoice, LocationChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";

/** Minimal machine row fields read by the start screen's device selector and pre-send validation. */
export type StartMachine = {
	readonly machine: MachineId;
	readonly name: string;
	readonly access: MachineAccess;
	readonly status: "ready" | "unavailable";
};

/** The machine a location choice targets (`null`: This device, unknown until `device` resolves). */
export function machineOfChoice(choice: LocationChoiceOrNull, device: MachineId | undefined): MachineId | undefined {
	if (choice === null) return device;
	return choice.kind === "scratch" ? choice.machine : choice.location.machine;
}

/**
 * Whether two location choices name the same target, treating `null` and a scratch folder on This device
 * (`device`) as identical.
 */
export function sameChoice(a: LocationChoiceOrNull, b: LocationChoiceOrNull, device: MachineId | undefined): boolean {
	if (a?.kind === "folder" && b?.kind === "folder") {
		return a.location.machine === b.location.machine && a.location.folder === b.location.folder;
	}
	if (a === b) return true;
	const scratchA = a === null ? device : a.kind === "scratch" ? a.machine : undefined;
	const scratchB = b === null ? device : b.kind === "scratch" ? b.machine : undefined;
	return scratchA !== undefined && scratchA === scratchB;
}

/**
 * What choosing `targetMachine` in the Device menu does to the start location while keeping the current project:
 * - Already on `targetMachine`: keep the current choice (preserves any custom folder picked there).
 * - Matches the current place's default machine: clear any override so the place's own default folder returns.
 * - Different machine: switch to a new scratch folder on `targetMachine` (a folder path from another machine
 *   cannot be assumed to exist there; the person can pick a specific folder on `targetMachine` next).
 */
export function pickDeviceChoice(
	targetMachine: MachineId,
	currentChoice: LocationChoiceOrNull | undefined,
	defaultChoice: LocationChoiceOrNull,
	device: MachineId | undefined,
):
	| { readonly kind: "keep" }
	| { readonly kind: "default" }
	| { readonly kind: "picked"; readonly location: LocationChoice } {
	if (currentChoice !== undefined && machineOfChoice(currentChoice, device) === targetMachine) {
		return { kind: "keep" };
	}
	if (machineOfChoice(defaultChoice, device) === targetMachine) {
		return { kind: "default" };
	}
	return { kind: "picked", location: { kind: "scratch", machine: targetMachine } };
}

/**
 * Resolves the explicit `location` input sent to `makeWorkspace` so the server validates and starts on the exact
 * displayed machine rather than silently falling back to This device if a preset's machine is unusable or offline.
 */
export function explicitStartLocation(
	shownLocation: LocationChoiceOrNull | undefined,
	device: MachineId | undefined,
): LocationChoice | null | undefined {
	if (shownLocation === undefined) return undefined;
	if (shownLocation === null) return device === undefined ? undefined : { kind: "scratch", machine: device };
	return shownLocation;
}

/** Pre-send check of the machine shown in the Device selector. */
export type MachineValidation =
	| { readonly kind: "ok"; readonly row: StartMachine }
	| { readonly kind: "loading" }
	| { readonly kind: "offline"; readonly name: string }
	| { readonly kind: "unusable"; readonly name: string }
	| { readonly kind: "missing" };

/** Checks whether the displayed machine is known, usable by the reader here, and currently online. */
export function validateStartMachine(
	shownLocation: LocationChoiceOrNull | undefined,
	device: MachineId | undefined,
	machines: readonly StartMachine[] | undefined,
): MachineValidation {
	if (shownLocation === undefined || machines === undefined) return { kind: "loading" };
	const machine = machineOfChoice(shownLocation, device);
	if (machine === undefined) return { kind: "loading" };
	const row = machines.find((each) => each.machine === machine);
	if (row === undefined) return { kind: "missing" };
	if (row.access !== "use") return { kind: "unusable", name: row.name };
	if (row.status === "unavailable") return { kind: "offline", name: row.name };
	return { kind: "ok", row };
}

/** Machines the person may use here, with This device first and the rest in server name order. */
export function sortUsableMachines<T extends StartMachine>(
	rows: readonly T[],
	device: MachineId | undefined,
): readonly T[] {
	const usable = rows.filter((row) => row.access === "use");
	return [...usable.filter((row) => row.machine === device), ...usable.filter((row) => row.machine !== device)];
}
