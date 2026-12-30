// What the page asks the server: alert this Mac that a session waits for an answer. The page asks only when a new
// question appears in the Inbox, and only an owner's ask is answered.

import { method, obj, Server, str } from "@earendil-works/pi-roam/v1";
import { alertsPlugin } from "./plugin.ts";

export const Alerts = alertsPlugin.remote("alerts", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** A banner and the system alert sound on the machine Pi Roam runs on. */
		notify: method(obj({ title: str(), body: str() })),
	},
});
