import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FolderPath } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { LocationChoice } from "@earendil-works/pi-roam/v1/sessions";
import {
	explicitStartLocation,
	machineOfChoice,
	pickDeviceChoice,
	type StartMachine,
	sameChoice,
	sortUsableMachines,
	validateStartMachine,
} from "../start-where-logic.ts";

const LOCAL = "m-local" as MachineId;
const AWOW = "m-awow" as MachineId;
const BUILD = "m-build" as MachineId;

const LOCAL_FOLDER: LocationChoice = {
	kind: "folder",
	location: { machine: LOCAL, folder: "/Users/giova/repos/webshop" as FolderPath },
};
const AWOW_FOLDER: LocationChoice = {
	kind: "folder",
	location: { machine: AWOW, folder: "/home/giova/webshop" as FolderPath },
};

const MACHINES: readonly StartMachine[] = [
	{ machine: AWOW, name: "giova@awow", access: "use", status: "ready" },
	{ machine: BUILD, name: "build-box", access: "use", status: "unavailable" },
	{ machine: LOCAL, name: "This device", access: "use", status: "ready" },
	{ machine: "m-readonly" as MachineId, name: "watch-only", access: "read", status: "ready" },
];

describe("start-where-logic", () => {
	it("resolves machine of null, scratch, and folder choices", () => {
		assert.equal(machineOfChoice(null, LOCAL), LOCAL);
		assert.equal(machineOfChoice(null, undefined), undefined);
		assert.equal(machineOfChoice({ kind: "scratch", machine: AWOW }, LOCAL), AWOW);
		assert.equal(machineOfChoice(AWOW_FOLDER, LOCAL), AWOW);
	});

	it("matches null and scratch on This device as the same choice", () => {
		assert.equal(sameChoice(null, { kind: "scratch", machine: LOCAL }, LOCAL), true);
		assert.equal(sameChoice(null, { kind: "scratch", machine: AWOW }, LOCAL), false);
		assert.equal(sameChoice(LOCAL_FOLDER, LOCAL_FOLDER, LOCAL), true);
		assert.equal(sameChoice(LOCAL_FOLDER, AWOW_FOLDER, LOCAL), false);
	});

	it("switches device to a scratch folder on another machine while keeping the project", () => {
		assert.deepEqual(pickDeviceChoice(AWOW, LOCAL_FOLDER, LOCAL_FOLDER, LOCAL), {
			kind: "picked",
			location: { kind: "scratch", machine: AWOW },
		});
	});

	it("restores the project default folder when switching device back to the project default machine", () => {
		assert.deepEqual(pickDeviceChoice(LOCAL, { kind: "scratch", machine: AWOW }, LOCAL_FOLDER, LOCAL), {
			kind: "default",
		});
		assert.deepEqual(pickDeviceChoice(LOCAL, AWOW_FOLDER, LOCAL_FOLDER, LOCAL), {
			kind: "default",
		});
	});

	it("keeps a custom folder when re-selecting the already active device", () => {
		const customLocal: LocationChoice = {
			kind: "folder",
			location: { machine: LOCAL, folder: "/Users/giova/other" as FolderPath },
		};
		assert.deepEqual(pickDeviceChoice(LOCAL, customLocal, LOCAL_FOLDER, LOCAL), { kind: "keep" });
	});

	it("always sends an explicit location choice naming the displayed machine", () => {
		assert.deepEqual(explicitStartLocation(null, LOCAL), { kind: "scratch", machine: LOCAL });
		assert.equal(explicitStartLocation(null, undefined), undefined);
		assert.deepEqual(explicitStartLocation(AWOW_FOLDER, LOCAL), AWOW_FOLDER);
		assert.deepEqual(explicitStartLocation({ kind: "scratch", machine: AWOW }, LOCAL), {
			kind: "scratch",
			machine: AWOW,
		});
	});

	it("rejects offline, unusable, and missing machines before starting a session", () => {
		assert.deepEqual(validateStartMachine(null, LOCAL, MACHINES), { kind: "ok", row: MACHINES[2] });
		assert.deepEqual(validateStartMachine({ kind: "scratch", machine: BUILD }, LOCAL, MACHINES), {
			kind: "offline",
			name: "build-box",
		});
		assert.deepEqual(validateStartMachine({ kind: "scratch", machine: "m-readonly" as MachineId }, LOCAL, MACHINES), {
			kind: "unusable",
			name: "watch-only",
		});
		assert.deepEqual(validateStartMachine({ kind: "scratch", machine: "m-gone" as MachineId }, LOCAL, MACHINES), {
			kind: "missing",
		});
		assert.deepEqual(validateStartMachine(null, undefined, MACHINES), { kind: "loading" });
	});

	it("orders usable machines with This device first and keeps offline usable machines visible", () => {
		assert.deepEqual(
			sortUsableMachines(MACHINES, LOCAL).map((row) => row.name),
			["This device", "giova@awow", "build-box"],
		);
	});
});
