// The right sidebar of a session: Pi Roam's own Files and Changes views as two tabs beside the panes. Open, tab and
// width are the person's, the same in every session; where each view stands is kept per session.

import { bool, num, type SessionId, str } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type Command,
	DockToRightIcon,
	plugin,
	useCommand,
	useCommandKeys,
	useComponent,
	useMessageText,
	useNarrowViewport,
	usePageSlot,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { FilesPane } from "@earendil-works/pi-roam/v1/web/files";
import { useHostedView } from "@earendil-works/pi-roam/v1/web/kit";
import { PaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { type SessionPart, SessionParts, type SideCommandsProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { ChangesPaneToken } from "@earendil-works/pi-roam/v1/web/vcs";
import { type PointerEvent as ReactPointerEvent, useCallback, useState } from "react";
import { messages } from "./messages.ts";
import { rightSidebarPlugin } from "./plugin.ts";
import styles from "./sidebar.module.css";

const web = plugin("pi-roam-right-sidebar");

export const SidebarHost = web.sidePart<undefined>("host");

export const ToggleRightSidebar: Command = {
	id: rightSidebarPlugin.id("toggle"),
	title: messages.message("toggle"),
	icon: DockToRightIcon,
	keys: ["mod+alt+b"],
};

/** The views shown, in tab order. */
const TABS: readonly string[] = [FilesPane.part, ChangesPaneToken.part];

const MIN_WIDTH = 260;
const MAX_WIDTH = 900;

const Open = web.pageSlot<boolean>("open", { initial: false, stored: { version: 1, schema: bool() } });
const Tab = web.pageSlot<string>("tab", { initial: FilesPane.part, stored: { version: 1, schema: str() } });
const Width = web.pageSlot<number>("width", { initial: 360, stored: { version: 1, schema: num() } });
/** Where a view stands in a session (`<session>/<part>`): its piece, as the address would hold it. */
const Piece = web.pageSlot<readonly string[]>("piece", { initial: [] });

type SideView = Extract<SessionPart, { readonly slot: "side" }>;

export function RightSidebar({ session, conversation }: SideCommandsProps<undefined>) {
	const narrow = useNarrowViewport();
	// A session placed in another app's pane has no title bar for the button, and too little room.
	const hosted = useHostedView();
	const hidden = narrow || hosted;
	const [open, setOpen] = usePageSlot(Open);
	useCommand(ToggleRightSidebar, hidden ? undefined : () => setOpen((now) => !now));
	if (hidden) return null;
	return (
		<>
			<Toggle onToggle={() => setOpen((now) => !now)} open={open} />
			{open ? <Panel conversation={conversation} session={session} /> : null}
		</>
	);
}

function Toggle({ open, onToggle }: { readonly open: boolean; readonly onToggle: () => void }) {
	const Item = useComponent(TitleBarItem);
	const keys = useCommandKeys(ToggleRightSidebar);
	if (Item === undefined) return null;
	const label = open ? "Hide right sidebar" : "Show right sidebar";
	return (
		<Item id={ToggleRightSidebar.id}>
			<button
				aria-expanded={open}
				aria-label={label}
				className={styles.toggle}
				onClick={onToggle}
				title={keys === null ? label : `${label} (${keys})`}
				type="button"
			>
				<DockToRightIcon aria-hidden="true" />
			</button>
		</Item>
	);
}

function Panel({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const text = useMessageText();
	const entries = useRegistry(SessionParts);
	const [tab, setTab] = usePageSlot(Tab);
	const [width, setWidth] = usePageSlot(Width);
	const [dragged, setDragged] = useState<number>();
	// A view is drawn when first shown and then kept: drawing it again would read the folder or the changes anew.
	const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
	const views = TABS.flatMap((part) => {
		const found = entries?.find((entry): entry is SideView => entry.slot === "side" && entry.part === part);
		return found === undefined ? [] : [found];
	});
	const active = views.find((view) => view.part === tab) ?? views[0];
	if (active === undefined) return null;
	if (!seen.has(active.part)) setSeen(new Set([...seen, active.part]));

	const startResize = (event: ReactPointerEvent<HTMLElement>) => {
		if (event.button !== 0) return;
		event.preventDefault();
		const handle = event.currentTarget;
		const panel = handle.parentElement;
		if (panel === null) return;
		handle.setPointerCapture(event.pointerId);
		const from = event.clientX;
		// The stylesheet caps the width by the room there is, so a drag starts from, and keeps, the width shown.
		const shown = panel.offsetWidth;
		handle.onpointermove = (move) => {
			setDragged(Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, shown + from - move.clientX))));
		};
		handle.onlostpointercapture = () => {
			handle.onpointermove = null;
			handle.onlostpointercapture = null;
			const next = panel.offsetWidth;
			setDragged(undefined);
			if (next !== shown) setWidth(next);
		};
	};

	return (
		<aside
			aria-label={text(messages.message("title"))}
			className={styles.panel}
			data-right-sidebar=""
			style={{ inlineSize: dragged ?? width }}
		>
			<hr aria-orientation="vertical" className={styles.resize} onPointerDown={startResize} />
			<div className={styles.frame}>
				<div className={styles.tabs} role="tablist">
					{views.map((view) => (
						<button
							aria-selected={view === active}
							className={styles.tab}
							key={view.part}
							onClick={() => setTab(view.part)}
							role="tab"
							type="button"
						>
							<view.icon />
							{text(view.title)}
						</button>
					))}
				</div>
				{views.map((view) =>
					view === active || seen.has(view.part) ? (
						<div className={styles.view} hidden={view !== active} key={view.part} role="tabpanel">
							<PaneShown value={view === active}>
								<View conversation={conversation} session={session} view={view} />
							</PaneShown>
						</div>
					) : null,
				)}
			</div>
		</aside>
	);
}

function View({
	view,
	session,
	conversation,
}: {
	readonly view: SideView;
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const [piece, setPiece] = usePageSlot(Piece, `${session}/${view.part}`);
	const onPiece = useCallback((next: readonly string[]) => setPiece(next), [setPiece]);
	return <view.component conversation={conversation} onPiece={onPiece} piece={piece} session={session} />;
}
