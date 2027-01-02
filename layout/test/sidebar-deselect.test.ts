import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type SidebarClick, type SidebarElement, shouldLeaveSession } from "../sidebar-deselect.ts";

function element(matchedSelectors: readonly string[] = []): SidebarElement {
	return {
		contains: () => false,
		closest: (selector: string) =>
			matchedSelectors.some((token) => selector.includes(token)) ? ({} as unknown) : null,
	};
}

function click(overrides: Partial<SidebarClick> = {}): SidebarClick {
	return {
		button: 0,
		defaultPrevented: false,
		altKey: false,
		ctrlKey: false,
		metaKey: false,
		shiftKey: false,
		target: element() as unknown as EventTarget,
		...overrides,
	};
}

describe("leaving the open session on an empty sidebar click", () => {
	it("leaves when a plain primary click hits empty space inside the sidebar during a session", () => {
		const target = element();
		const container = { contains: (node: unknown) => node === target };
		assert.equal(
			shouldLeaveSession(click({ target: target as unknown as EventTarget }), container, true, false),
			true,
		);
	});

	it("does nothing when not inside a session or when text is selected", () => {
		const target = element();
		const container = { contains: (node: unknown) => node === target };
		assert.equal(
			shouldLeaveSession(click({ target: target as unknown as EventTarget }), container, false, false),
			false,
		);
		assert.equal(
			shouldLeaveSession(click({ target: target as unknown as EventTarget }), container, true, true),
			false,
		);
	});

	it("ignores clicks outside the sidebar container (e.g. portaled menus or dialogs)", () => {
		const target = element();
		const container = { contains: () => false };
		assert.equal(
			shouldLeaveSession(click({ target: target as unknown as EventTarget }), container, true, false),
			false,
		);
	});

	it("ignores non-primary, modified, or prevented clicks", () => {
		const target = element();
		const container = { contains: (node: unknown) => node === target };
		const base = { target: target as unknown as EventTarget };
		assert.equal(shouldLeaveSession(click({ ...base, button: 2 }), container, true, false), false);
		assert.equal(shouldLeaveSession(click({ ...base, defaultPrevented: true }), container, true, false), false);
		assert.equal(shouldLeaveSession(click({ ...base, metaKey: true }), container, true, false), false);
		assert.equal(shouldLeaveSession(click({ ...base, ctrlKey: true }), container, true, false), false);
		assert.equal(shouldLeaveSession(click({ ...base, altKey: true }), container, true, false), false);
		assert.equal(shouldLeaveSession(click({ ...base, shiftKey: true }), container, true, false), false);
	});

	it("ignores clicks on cards, tabs, buttons, links, and scrollbars", () => {
		for (const token of [
			"[data-roam-session-card]",
			"[data-roam-session-tabs]",
			"button",
			"a",
			"[data-orientation]",
			"[role='scrollbar']",
		]) {
			const target = element([token]);
			const container = { contains: (node: unknown) => node === target };
			assert.equal(
				shouldLeaveSession(click({ target: target as unknown as EventTarget }), container, true, false),
				false,
				`should ignore click inside ${token}`,
			);
		}
	});
});
