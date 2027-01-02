import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	type SessionEscapeKey,
	type SidebarClick,
	type SidebarElement,
	shouldLeaveSession,
	shouldLeaveSessionOnKey,
} from "../sidebar-deselect.ts";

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

function keydown(overrides: Partial<SessionEscapeKey> = {}): SessionEscapeKey {
	return {
		key: "Escape",
		repeat: false,
		defaultPrevented: false,
		isComposing: false,
		keyCode: 27,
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

describe("leaving the open session on Escape", () => {
	it("leaves on a plain Escape inside a session when no overlay is open", () => {
		assert.equal(shouldLeaveSessionOnKey(keydown(), true, false), true);
		assert.equal(shouldLeaveSessionOnKey(keydown({ target: null }), true, false), true);
	});

	it("leaves when focus is in an empty session composer", () => {
		const emptyComposerField = element([
			"[contenteditable]:not([contenteditable='false'])",
			"[data-composer][data-empty]",
		]);
		assert.equal(
			shouldLeaveSessionOnKey(keydown({ target: emptyComposerField as unknown as EventTarget }), true, false),
			true,
		);
	});

	it("does nothing when not inside a session or while an overlay is open", () => {
		assert.equal(shouldLeaveSessionOnKey(keydown(), false, false), false);
		assert.equal(shouldLeaveSessionOnKey(keydown(), true, true), false);
	});

	it("ignores non-Escape, repeated, prevented, composing, or modified presses", () => {
		assert.equal(shouldLeaveSessionOnKey(keydown({ key: "Enter" }), true, false), false);
		assert.equal(shouldLeaveSessionOnKey(keydown({ repeat: true }), true, false), false);
		assert.equal(shouldLeaveSessionOnKey(keydown({ defaultPrevented: true }), true, false), false);
		assert.equal(shouldLeaveSessionOnKey(keydown({ isComposing: true }), true, false), false);
		assert.equal(shouldLeaveSessionOnKey(keydown({ keyCode: 229 }), true, false), false);
		assert.equal(shouldLeaveSessionOnKey(keydown({ altKey: true }), true, false), false);
		assert.equal(shouldLeaveSessionOnKey(keydown({ ctrlKey: true }), true, false), false);
		assert.equal(shouldLeaveSessionOnKey(keydown({ metaKey: true }), true, false), false);
		assert.equal(shouldLeaveSessionOnKey(keydown({ shiftKey: true }), true, false), false);
	});

	it("ignores Escape inside non-empty composers, other editable fields, and terminals", () => {
		for (const token of [
			"input",
			"textarea",
			"select",
			"[contenteditable]:not([contenteditable='false'])",
			"[role='textbox']",
			"[data-terminal]",
			"[data-terminal-input]",
		]) {
			const target = element([token]);
			assert.equal(
				shouldLeaveSessionOnKey(keydown({ target: target as unknown as EventTarget }), true, false),
				false,
				`should ignore Escape inside ${token}`,
			);
		}
		const inputInsideEmptyComposer = element(["input", "[data-composer][data-empty]"]);
		assert.equal(
			shouldLeaveSessionOnKey(keydown({ target: inputInsideEmptyComposer as unknown as EventTarget }), true, false),
			false,
		);
	});
});
