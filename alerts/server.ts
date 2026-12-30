// The plugin's server facet: an alert is a macOS banner and the system alert sound on the machine Pi Roam runs on.
// Owners only: it runs a program on this machine.

import { execFile } from "node:child_process";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { Alerts } from "./contract.ts";
import { notifyArgs } from "./mac-notify.ts";

const NOTIFY_TIMEOUT_MS = 10_000;

export default defineFacet((host) => {
	host.serve(
		Alerts,
		() => ({
			notify: async ({ title, body }) => {
				await run("osascript", notifyArgs(title, body), NOTIFY_TIMEOUT_MS);
				return null;
			},
		}),
		{ admit: admitOwner },
	);
});

function run(program: string, args: readonly string[], timeout: number): Promise<void> {
	return new Promise((resolve, reject) => {
		execFile(program, args, { timeout }, (error) => (error === null ? resolve() : reject(error)));
	});
}
