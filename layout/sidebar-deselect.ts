// Decides whether an empty sidebar click or an unhandled Escape press should leave the open session for the Coding
// start screen.

/** Interactive controls, session cards, tab strip, and scrollbars inside the sidebar that own their own clicks. */
export const SIDEBAR_INTERACTIVE = [
	"a",
	"button",
	"input",
	"textarea",
	"select",
	"[role='button']",
	"[role='menuitem']",
	"[role='tab']",
	"[role='scrollbar']",
	"[data-orientation]",
	"[data-roam-session-tabs]",
	"[data-roam-session-card]",
].join(", ");

/** Open overlays that own Escape and outside clicks before the rail can leave the session. */
export const OPEN_OVERLAY = [
	"dialog[open]",
	"[role='dialog']:not([hidden]):not([data-closed])",
	"[role='alertdialog']:not([hidden]):not([data-closed])",
	"[role='menu']:not([hidden]):not([data-closed])",
	"[role='listbox']:not([hidden]):not([data-closed])",
].join(", ");

/** Editable controls and terminals where Escape belongs to the focused widget unless it is an empty session composer. */
export const EDITABLE_TARGET = [
	"input",
	"textarea",
	"select",
	"[contenteditable]:not([contenteditable='false'])",
	"[role='textbox']",
	"[data-terminal]",
	"[data-terminal-input]",
].join(", ");

const EMPTY_COMPOSER = "[data-composer][data-empty]";
const NON_COMPOSER_INPUT = "input, textarea, select, [data-terminal], [data-terminal-input]";

/** Minimal click event shape `shouldLeaveSession` checks. */
export type SidebarClick = {
	readonly button: number;
	readonly defaultPrevented: boolean;
	readonly altKey: boolean;
	readonly ctrlKey: boolean;
	readonly metaKey: boolean;
	readonly shiftKey: boolean;
	readonly target: EventTarget | null;
};

/** Minimal keydown event shape `shouldLeaveSessionOnKey` checks. */
export type SessionEscapeKey = {
	readonly key: string;
	readonly repeat: boolean;
	readonly defaultPrevented: boolean;
	readonly isComposing: boolean;
	readonly keyCode: number;
	readonly altKey: boolean;
	readonly ctrlKey: boolean;
	readonly metaKey: boolean;
	readonly shiftKey: boolean;
	readonly target: EventTarget | null;
};

/** Minimal DOM element capabilities needed by `shouldLeaveSession` and `shouldLeaveSessionOnKey`. */
export type SidebarElement = {
	contains(node: unknown): boolean;
	closest(selector: string): unknown;
};

function isElementTarget(target: EventTarget | null): target is EventTarget & Pick<SidebarElement, "closest"> {
	return target !== null && typeof target === "object" && "closest" in target && typeof target.closest === "function";
}

/**
 * Whether a click inside `container` landed on empty sidebar space while a session is open, so the rail should leave
 * it for the Coding start screen.
 */
export function shouldLeaveSession(
	event: SidebarClick,
	container: Pick<SidebarElement, "contains">,
	isSession: boolean,
	hasSelection: boolean,
): boolean {
	if (!isSession || hasSelection) return false;
	if (event.button !== 0 || event.defaultPrevented) return false;
	if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
	const target = event.target;
	if (!isElementTarget(target)) return false;
	if (!container.contains(target)) return false;
	return target.closest(SIDEBAR_INTERACTIVE) === null;
}

/**
 * Whether a bubbling `keydown` event is an unhandled plain `Escape` press that should leave the open session for the
 * Coding start screen.
 */
export function shouldLeaveSessionOnKey(event: SessionEscapeKey, isSession: boolean, overlayOpen: boolean): boolean {
	if (!isSession || overlayOpen) return false;
	if (event.key !== "Escape" || event.repeat || event.defaultPrevented) return false;
	if (event.isComposing || event.keyCode === 229) return false;
	if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
	const target = event.target;
	if (isElementTarget(target) && target.closest(EDITABLE_TARGET) !== null) {
		return target.closest(EMPTY_COMPOSER) !== null && target.closest(NON_COMPOSER_INPUT) === null;
	}
	return true;
}
