// The plugin's web facet: one alert for every question the Inbox holds waiting, each told once. It draws nothing,
// and stays quiet while the page has the focus, where the rail already turns the session yellow.

import { defineFacet, type RequestId, RequestInbox } from "@earendil-works/pi-roam/v1";
import { PageConnection, pageHold, useAction, useHeld, useMe, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useRef } from "react";
import { Alerts } from "./contract.ts";
import { alertsOf, allWaiting } from "./question-alert.ts";

const NO_READ = [] as const;
/** How many waiting requests one read asks for. */
const PAGE = 50;

/** Every question told in this page's life, so the Inbox's next read tells nobody twice. */
const told = new Set<string>();

export default defineFacet((_host, self) => {
	pageHold(self, AlertWatch);
});

function AlertWatch(): null {
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const inbox = useHeld(RequestInbox, owner ? {} : undefined, ["revision"]);
	const held = inbox.kind === "ready" ? inbox.held : undefined;
	const revision = held?.data.revision;
	const connection = useRegistry(PageConnection);
	const connected = connection === undefined || connection === "connected";
	const alerts = useHeld(Alerts, owner ? {} : undefined, NO_READ);
	const notify = alerts.kind === "ready" ? alerts.held.plain : undefined;
	const read = useAction(held).overlap;
	const send = useAction(alerts.kind === "ready" ? alerts.held : undefined).overlap;
	const generation = useRef(0);

	const look = useEffectEvent(async () => {
		if (held === undefined || notify === undefined || !connected) return;
		const mine = ++generation.current;
		if (quiet()) return;
		const rows = await allWaiting<RequestId>((after) =>
			read((ctx) => held.plain.actionablePage({ limit: PAGE, ...(after === undefined ? {} : { after }) }, ctx)).then(
				(reply) => (reply.kind === "done" ? reply.value : undefined),
			),
		);
		// A newer read supersedes this one, and a failed page tells nothing.
		if (rows === undefined || mine !== generation.current) return;
		// A question the Inbox no longer holds is forgotten: it is answered or gone.
		const pending = new Set(rows.map((row) => row.request));
		for (const request of told) if (!pending.has(request)) told.delete(request);
		for (const alert of alertsOf(rows, told)) {
			// The page had the focus back, or the Inbox moved on: the ones left are theirs to tell.
			if (quiet() || mine !== generation.current) return;
			if (told.has(alert.request)) continue;
			told.add(alert.request);
			await send((ctx) => notify.notify({ title: alert.title, body: alert.body }, ctx));
		}
	});

	// biome-ignore lint/correctness/useExhaustiveDependencies: the Inbox's revision says it moved: read again.
	useEffect(() => {
		void look();
	}, [held, revision, connected, notify]);
	return null;
}

/** Whether the person is looking at Pi Roam now, where the rail's yellow says it already. */
function quiet(): boolean {
	return document.hasFocus() && !document.hidden;
}
