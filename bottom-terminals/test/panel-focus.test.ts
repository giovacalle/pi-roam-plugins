import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { focusMessageBox, givesFocusBack, mayTakeTerminalFocus } from "../panel-focus.ts";

/** A stand-in for the DOM the focus helpers read; node has no DOM. */
function world(where: "nowhere" | "body" | "panel" | "toggle" | "elsewhere", selecting = false) {
	const body = { tag: "body" } as unknown as Element;
	const inside = { tag: "inside" } as unknown as Element;
	const toggle = {
		hasAttribute: (name: string) => name === "data-bottom-terminals-toggle",
	} as unknown as Element;
	const elsewhere = { hasAttribute: () => false } as unknown as Element;
	const activeElement = { nowhere: null, body, panel: inside, toggle, elsewhere }[where];
	const doc = {
		body,
		activeElement,
		// What the composer's prompt holds is a contenteditable DIV when a press selects part of it.
		getSelection: () => ({ isCollapsed: !selecting }),
	};
	const panel = {
		ownerDocument: doc,
		closest: () => null,
		contains: (node: Element | null) => node === inside,
	} as unknown as Element;
	return { panel, inside, elsewhere, toggle, body };
}

describe("closing the bottom panel", () => {
	it("gives the focus back to the message box from the panel's terminal, its button or nowhere", () => {
		for (const where of ["panel", "toggle", "body", "nowhere"] as const) {
			const { panel } = world(where);
			assert.equal(givesFocusBack(panel.ownerDocument.activeElement, panel), true, where);
		}
	});

	it("leaves the focus alone where it is a field somewhere else", () => {
		const { panel, elsewhere } = world("elsewhere");
		assert.equal(givesFocusBack(elsewhere, panel), false);
	});
});

describe("a terminal arriving in the bottom panel", () => {
	it("takes the focus while the person is still in the panel or nowhere", () => {
		assert.equal(mayTakeTerminalFocus(world("panel").panel), true);
		assert.equal(mayTakeTerminalFocus(world("nowhere").panel), true);
		assert.equal(mayTakeTerminalFocus(world("body").panel), true);
	});

	it("leaves the focus where the person moved it while a slow machine opened the terminal", () => {
		assert.equal(mayTakeTerminalFocus(world("elsewhere").panel), false);
		assert.equal(mayTakeTerminalFocus(world("nowhere", true).panel), false);
		assert.equal(mayTakeTerminalFocus(world("panel", true).panel), false);
	});
});

describe("the message box the panel gives the focus back to", () => {
	/** The session's composers, each a stand-in that only says whether it belongs to a subagent and what it focuses. */
	function withComposers(composers: readonly ("main" | "subagent")[]) {
		const focused: string[] = [];
		const each = composers.map((kind) => {
			const field = {
				isContentEditable: false,
				focus: () => focused.push(kind),
			};
			return {
				querySelector: (selector: string) => (selector === "[data-message]" ? field : null),
				closest: (selector: string) => (selector === "[data-subagents-pane]" && kind === "subagent" ? {} : null),
			};
		});
		const session = { querySelectorAll: () => each };
		const panel = {
			closest: (selector: string) => (selector === "[data-coding-session]" ? session : null),
		} as unknown as Element;
		focusMessageBox(panel);
		return focused;
	}

	it("is the main conversation's composer, not a subagent tab's", () => {
		assert.deepEqual(withComposers(["subagent", "main"]), ["main"]);
	});

	it("is none while only a subagent's composer stands in the session", () => {
		assert.deepEqual(withComposers(["subagent"]), []);
	});
});
