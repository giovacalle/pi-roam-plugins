// Where an editor tab shows, as its piece of the address (`~side/pi-roam-text-editor.file/<machine>/<path…>`): the
// file's machine and its full path on it. No spot is the tab's start: the picker, which opens a file in a tab of its
// own; nothing of it is written into the address.

import { checkValue, pathSegments, segmentsPath } from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

/** A machine and a full path on it: the file a tab edits. */
export type EditorSpot = { readonly machine: MachineId; readonly path: string };

/** An editor tab's route shape: a file's spot, or none (the picker). */
export const editorRoute: RouteShape<EditorSpot | undefined> = {
	parse: (segments) => {
		const [machine, ...names] = segments;
		if (machine === undefined) return { value: undefined, inner: [] };
		// A segment of the address: checked against the brand's schema before it is taken as one.
		if (checkValue(MachineId, machine) !== undefined) return undefined;
		const path = segmentsPath(names);
		return path === undefined ? undefined : { value: { machine: machine as MachineId, path }, inner: [] };
	},
	format: (spot) => (spot === undefined ? [] : [spot.machine, ...pathSegments(spot.path)]),
};
