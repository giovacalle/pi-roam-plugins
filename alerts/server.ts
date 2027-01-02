// The plugin's server facet: an alert is a macOS banner and the system alert sound on the machine Pi Roam runs on, and
// it serves the live sessions selection watched for Done and Failed transitions.

import { execFile } from "node:child_process";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner, serveSelections } from "@earendil-works/pi-roam/v1/server";
import { Alerts } from "./contract.ts";
import { notifyArgs } from "./mac-notify.ts";
import { AlertSessions } from "./sessions-list.ts";

const NOTIFY_TIMEOUT_MS = 10_000;

export default defineFacet((host) => {
	serveSelections(host, [AlertSessions]);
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
