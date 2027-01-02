// The plugin's web facet: macOS banners and sound for actionable Inbox requests ("Needs you") and session finishes or
// failures ("Done" / "Failed"). It draws nothing, stays quiet while the page has focus, seeds on first read so reloads
// never replay old items, and records items seen in focus so leaving the window never alerts retroactively.

import { defineFacet, PI_WORKSPACE, type RequestId, RequestInbox } from "@earendil-works/pi-roam/v1";
import {
	PageConnection,
	pageHold,
	useAction,
	useHeld,
	useMe,
	useRegistry,
	useSelection,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useEffectEvent, useRef } from "react";
import { Alerts } from "./contract.ts";
import { alertsPlugin } from "./plugin.ts";
import { allWaiting, reconcileInbox, waitingSessionsOf } from "./question-alert.ts";
import { type SessionHistory, sessionAlertsOf } from "./session-alert.ts";
import { AlertSessions } from "./sessions-list.ts";

const NO_READ = [] as const;
/** How many waiting requests one read asks for. */
const PAGE = 50;
const SCREEN = { screen: alertsPlugin.id("watch") } as const;

export default defineFacet((_host, self) => {
	pageHold(self, AlertWatch);
});

function AlertWatch(): ReactNode {
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	return owner ? <OwnerAlertWatch /> : null;
}

function OwnerAlertWatch(): null {
	const inbox = useHeld(RequestInbox, {}, ["revision"]);
	const held = inbox.kind === "ready" ? inbox.held : undefined;
	const revision = held?.data.revision;
	const connection = useRegistry(PageConnection);
	const connected = connection === undefined || connection === "connected";
	const alerts = useHeld(Alerts, {}, NO_READ);
	const notify = alerts.kind === "ready" ? alerts.held.plain : undefined;
	const read = useAction(held).overlap;
	const send = useAction(alerts.kind === "ready" ? alerts.held : undefined).overlap;
	const sessions = useSelection(AlertSessions, { workspace: PI_WORKSPACE, ...SCREEN });

	const inboxState = useRef<{ seeded: boolean; readonly seen: Set<string> }>({ seeded: false, seen: new Set() });
	const waiting = useRef<ReadonlySet<string>>(new Set());
	const inboxSync = useRef<Promise<void>>(Promise.resolve());
	const prevSessions = useRef<SessionHistory>(undefined);
	const generation = useRef(0);

	const look = useEffectEvent(() => {
		if (held === undefined || !connected) return;
		const mine = ++generation.current;
		const fetched = allWaiting<RequestId>((after) =>
			read((ctx) => held.plain.actionablePage({ limit: PAGE, ...(after === undefined ? {} : { after }) }, ctx)).then(
				(reply) => (reply.kind === "done" ? reply.value : undefined),
			),
		).then((rows) => {
			if (rows !== undefined && mine === generation.current) waiting.current = waitingSessionsOf(rows);
			return rows;
		});
		inboxSync.current = fetched.then(() => {});
		void fetched.then(async (rows) => {
			// A newer read supersedes this one, and a failed page changes nothing.
			if (rows === undefined || mine !== generation.current) return;
			const isQuiet = quiet();
			const { seeded, alerts: pending } = reconcileInbox(rows, inboxState.current, isQuiet);
			inboxState.current.seeded = seeded;
			if (isQuiet || notify === undefined || pending.length === 0) return;
			for (let i = 0; i < pending.length; i++) {
				if (mine !== generation.current) return;
				if (quiet()) {
					// Focus returned mid-burst: absorb the remaining requests so leaving the window never replays them.
					for (let j = i; j < pending.length; j++) inboxState.current.seen.add(pending[j]!.request);
					return;
				}
				const alert = pending[i]!;
				if (inboxState.current.seen.has(alert.request)) continue;
				inboxState.current.seen.add(alert.request);
				const sent = await send((ctx) => notify.notify({ title: alert.title, body: alert.body }, ctx));
				// A banner that did not show is not told: the next read tries again.
				if (sent.kind !== "done") inboxState.current.seen.delete(alert.request);
			}
		});
	});

	// biome-ignore lint/correctness/useExhaustiveDependencies: the Inbox's revision says it moved: read again.
	useEffect(() => {
		look();
	}, [held, revision, connected, notify]);

	const checkSessions = useEffectEvent(() => {
		if (sessions.kind !== "ready" || !connected) return;
		const isQuiet = quiet();
		// Wait for the Alerts facet before consuming a real unfocused transition; always seed or absorb focused updates.
		if (prevSessions.current !== undefined && !isQuiet && notify === undefined) return;
		const { next, alerts: pending } = sessionAlertsOf(sessions.rows, prevSessions.current, waiting.current);
		prevSessions.current = next;
		if (isQuiet || notify === undefined || pending.length === 0) return;
		const deliver = notify;
		for (const alert of pending) {
			if (alert.kind === "failed") {
				void send((ctx) => deliver.notify({ title: alert.title, body: alert.body }, ctx));
				continue;
			}
			// Wait for any in-flight Inbox fetch so a session that just raised a request does not also fire Done.
			void (async () => {
				let synced = inboxSync.current;
				await synced;
				while (inboxSync.current !== synced) {
					synced = inboxSync.current;
					await synced;
				}
				if (quiet() || waiting.current.has(alert.session)) return;
				void send((ctx) => deliver.notify({ title: alert.title, body: alert.body }, ctx));
			})();
		}
	});

	// biome-ignore lint/correctness/useExhaustiveDependencies: react to each ready snapshot of live sessions.
	useEffect(() => {
		checkSessions();
	}, [sessions, connected, notify]);

	return null;
}

/** Whether the person is looking at Pi Roam now, where the rail already shows status. */
function quiet(): boolean {
	return document.hasFocus() && !document.hidden;
}
