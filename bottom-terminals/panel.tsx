// The terminal panel at the bottom of a session: Pi Roam's own Terminals pane (the `pi.terminals.pane` side entry of
// `SessionParts`) drawn straight from the registry, inside the session's frame, so the terminals are the session's
// and run where the session works, over SSH too. Open and height are the person's, the same in every session; the
// terminal shown is kept per session. The pane is drawn at the first opening and then kept mounted, hidden while the
// panel is closed (as Pi Roam's own pane grid keeps it): drawing it again would detach the view, lose the scrollback
// on the page and drop the input queued behind a resize. Closing ends nothing: the terminal runs on its machine's
// daemon. The focus follows the panel (`panel-focus.ts`): opening it or a terminal shown in it focuses the terminal,
// closing it gives the focus back to the message box, and a reload with the panel open leaves the focus alone.

import { bool, num, type SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type Command,
	plugin,
	TerminalIcon,
	useCommand,
	useCommandKeys,
	useComponent,
	useMessageText,
	useNarrowViewport,
	usePageSlot,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { useHostedView } from "@earendil-works/pi-roam/v1/web/kit";
import { TerminalsPane } from "@earendil-works/pi-roam/v1/web/terminals";
import { type SessionPart, SessionParts, type SideCommandsProps } from "@earendil-works/pi-roam/v1/web/transcript";
import {
	type PointerEvent as ReactPointerEvent,
	type RefObject,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { messages } from "./messages.ts";
import styles from "./panel.module.css";
import { focusMessageBox, givesFocusBack, mayTakeTerminalFocus } from "./panel-focus.ts";
import { roomOf, shownHeight } from "./panel-height.ts";
import { bottomTerminalsPlugin } from "./plugin.ts";

const web = plugin("pi-roam-bottom-terminals");

export const BottomTerminalsHost = web.sidePart<undefined>("host");

export const ToggleBottomTerminals: Command = {
	id: bottomTerminalsPlugin.id("toggle"),
	title: messages.message("toggle"),
	icon: TerminalIcon,
	keys: ["mod+alt+t"],
};

const Open = web.pageSlot<boolean>("open", { initial: false, stored: { version: 1, schema: bool() } });
const Height = web.pageSlot<number>("height", { initial: 280, stored: { version: 1, schema: num() } });
/** The terminal shown in a session, as the address piece holds it (`<session>/<part>`). */
const Piece = web.pageSlot<readonly string[]>("piece", { initial: [] });

type SideView = Extract<SessionPart, { readonly slot: "side" }>;

/** Where the person's last press of the button or key asks the focus to go, once the panel has taken its new state. */
type FocusWant = "panel" | "message" | undefined;

export function BottomTerminals({ session, conversation }: SideCommandsProps<undefined>) {
	const narrow = useNarrowViewport();
	// A session placed in another app's pane has no title bar for the button, and too little room.
	const hosted = useHostedView();
	const entries = useRegistry(SessionParts);
	const view = entries?.find((entry): entry is SideView => entry.slot === "side" && entry.part === TerminalsPane.part);
	const hidden = narrow || hosted || view === undefined;
	const [open, setOpen] = usePageSlot(Open);
	// Drawn when first opened and then kept mounted, hidden while closed (see the file's head).
	const [seen, setSeen] = useState(false);
	// The focus moves only for a press of the person's own: a stored `open` arriving after a reload, or another
	// session's frame mounting, leaves the focus where it is.
	const wanted = useRef<FocusWant>(undefined);
	const toggle = () => {
		const next = !open;
		wanted.current = next ? "panel" : "message";
		setOpen(next);
	};
	useCommand(ToggleBottomTerminals, hidden ? undefined : toggle);
	if (hidden || view === undefined) return null;
	if (open && !seen) setSeen(true);
	return (
		<>
			<Toggle onToggle={toggle} open={open} />
			{open || seen ? (
				<Panel conversation={conversation} open={open} session={session} view={view} wanted={wanted} />
			) : null}
		</>
	);
}

function Toggle({ open, onToggle }: { readonly open: boolean; readonly onToggle: () => void }) {
	const Item = useComponent(TitleBarItem);
	const text = useMessageText();
	const keys = useCommandKeys(ToggleBottomTerminals);
	if (Item === undefined) return null;
	const label = text(messages.message(open ? "hide" : "show"));
	return (
		<Item id={ToggleBottomTerminals.id}>
			<button
				aria-expanded={open}
				aria-label={label}
				className={styles.toggle}
				data-bottom-terminals-toggle=""
				onClick={onToggle}
				title={keys === null ? label : `${label} (${keys})`}
				type="button"
			>
				<TerminalIcon aria-hidden="true" />
			</button>
		</Item>
	);
}

function Panel({
	open,
	wanted,
	session,
	conversation,
	view,
}: {
	readonly open: boolean;
	readonly wanted: RefObject<FocusWant>;
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly view: SideView;
}) {
	const text = useMessageText();
	const [height, setHeight] = usePageSlot(Height);
	const [piece, setPiece] = usePageSlot(Piece, `${session}/${view.part}`);
	const onPiece = useCallback((next: readonly string[]) => setPiece(next), [setPiece]);
	const [dragged, setDragged] = useState<number>();
	const [room, setRoom] = useState<number>();
	const [aside, setAside] = useState<HTMLElement | null>(null);
	const frame = useRef<HTMLDivElement>(null);
	const shownPiece = piece.join("/");
	const wasPiece = useRef(shownPiece);
	// The panel lives inside the session's frame, whose height tells how much it may take without crowding the chat.
	useLayoutEffect(() => {
		const frame = aside?.parentElement ?? null;
		if (frame === null) return;
		const measure = () => setRoom(roomOf(frame.clientHeight));
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(frame);
		return () => observer.disconnect();
	}, [aside]);

	// The focus follows the panel (see `panel-focus.ts`): opening it by the person's press, or showing another terminal
	// in it (a new one, a switch), puts the focus in the terminal; closing it by their press gives the focus back to
	// the message box. Nothing happens on a first draw or when a stored state arrives late, so a reload with the panel
	// open leaves the focus where it was.
	useEffect(() => {
		const want = wanted.current;
		wanted.current = undefined;
		const moved = shownPiece !== wasPiece.current;
		wasPiece.current = shownPiece;
		const target = frame.current;
		if (target === null) return;
		if (!open) {
			if (want === "message" && givesFocusBack(document.activeElement, target)) focusMessageBox(target);
			return;
		}
		// A terminal opened from a slow machine arrives later: it takes the focus only if the person has not moved away.
		if (want === "panel" || (moved && mayTakeTerminalFocus(target))) target.focus({ preventScroll: true });
	}, [open, shownPiece, wanted]);

	const startResize = (event: ReactPointerEvent<HTMLElement>) => {
		if (event.button !== 0) return;
		event.preventDefault();
		const handle = event.currentTarget;
		const panel = handle.parentElement;
		if (panel === null) return;
		handle.setPointerCapture(event.pointerId);
		const from = event.clientY;
		// The frame caps the height, so a drag starts from, and keeps, the height shown.
		const start = panel.offsetHeight;
		handle.onpointermove = (move) => {
			setDragged(shownHeight(start + from - move.clientY, room));
		};
		handle.onlostpointercapture = () => {
			handle.onpointermove = null;
			handle.onlostpointercapture = null;
			const next = panel.offsetHeight;
			setDragged(undefined);
			// Hidden mid-drag (the shortcut, the window narrowed): a box of no height is no height to keep.
			if (next > 0 && next !== start) setHeight(next);
		};
	};

	return (
		<aside
			aria-label={text(messages.message("title"))}
			className={styles.panel}
			// The frame's grid rules follow the open state: a panel put away is no grid item.
			data-bottom-terminals={open ? "" : undefined}
			hidden={!open}
			ref={setAside}
			style={{ blockSize: shownHeight(dragged ?? height, room) }}
		>
			<hr
				aria-label={text(messages.message("resize"))}
				aria-orientation="horizontal"
				className={styles.resize}
				onPointerDown={startResize}
			/>
			<div className={styles.frame} ref={frame} tabIndex={-1}>
				<view.component conversation={conversation} onPiece={onPiece} piece={piece} session={session} />
			</div>
		</aside>
	);
}
