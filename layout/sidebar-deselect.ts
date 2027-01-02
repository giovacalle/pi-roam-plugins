// Decides whether a click inside the sidebar landed on empty background and should leave the open session, after
// Herdr's sidebar click-outside deselect.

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

/** Minimal DOM element capabilities needed by `shouldLeaveSession`. */
export type SidebarElement = {
	contains(node: unknown): boolean;
	closest(selector: string): unknown;
};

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
	if (
		target === null ||
		typeof target !== "object" ||
		!("closest" in target) ||
		typeof target.closest !== "function"
	) {
		return false;
	}
	if (!container.contains(target)) return false;
	return target.closest(SIDEBAR_INTERACTIVE) === null;
}
