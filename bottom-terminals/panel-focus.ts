// Where the focus goes as the bottom panel opens and closes: opening it, or a terminal shown in it, puts the focus in
// the terminal; closing it gives the focus back to the session's message box. The panel's frame carries the tabindex
// (`tabIndex={-1}`) Pi Roam's Terminals pane moves the focus from to its terminal's input (`useFocusFromAround`).

/**
 * Whether closing the panel gives the focus back to the message box: the focus was in the panel, on its button or
 * nowhere. Elsewhere (a field of another plugin, a sheet) it is left alone.
 */
export function givesFocusBack(at: Element | null, panel: Element): boolean {
	if (at === null || at === panel.ownerDocument.body) return true;
	// The panel's title bar button carries `data-bottom-terminals-toggle`.
	return panel.contains(at) || at.hasAttribute("data-bottom-terminals-toggle");
}

/**
 * Whether a terminal arriving in the panel (New, Start again, a switch in the list) may take the focus: the focus is
 * still in the panel or nowhere, and no text is selected. A person who moved to the message box or another field while
 * a slow machine opened the terminal keeps the focus where they put it.
 */
export function mayTakeTerminalFocus(panel: Element): boolean {
	const doc = panel.ownerDocument;
	const at = doc.activeElement;
	const free = at === null || at === doc.body || panel.contains(at);
	return free && (doc.getSelection()?.isCollapsed ?? true);
}

/**
 * Puts the focus in the session's message box (the main conversation's prompt), the caret at the end of what it holds.
 * A subagent's tab has a composer of its own (`data-subagents-pane`): the session's is the one that is not one.
 */
export function focusMessageBox(panel: Element): void {
	const session = panel.closest("[data-coding-session]");
	const composers = session === null ? [] : [...session.querySelectorAll<HTMLElement>("[data-composer]")];
	const main = composers.find((each) => each.closest("[data-subagents-pane]") === null);
	// No main conversation's composer (a subagent's tab alone in the group: Chat unmounted): nothing to give it to.
	if (main === undefined) return;
	// `data-message` is Pi Roam's own prompt; the composer's field and its textbox are the documented hooks.
	const field =
		main.querySelector<HTMLElement>("[data-message]") ??
		main.querySelector<HTMLElement>('[data-composer-field] [role="textbox"]');
	if (field == null) return;
	field.focus({ preventScroll: true });
	if (!field.isContentEditable) return;
	const selection = field.ownerDocument.getSelection();
	if (selection === null) return;
	selection.selectAllChildren(field);
	selection.collapseToEnd();
}
