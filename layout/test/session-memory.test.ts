import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type KeptFacts, keepFacts, MAX_KEPT, parseKept, type SeenFacts } from "../session-memory.ts";

const SEEN: SeenFacts = {
	placed: true,
	folder: "shop",
	folderPath: "/home/me/projects/shop",
	machine: "box-a",
	branch: "main",
	branchRead: true,
};
const KEPT: KeptFacts = { folder: "shop", folderPath: "/home/me/projects/shop", machine: "box-a", branch: "main" };

describe("keepFacts", () => {
	it("keeps where a session works", () => {
		assert.deepEqual(keepFacts({}, "a", SEEN), { a: KEPT });
	});

	it("keeps nothing while the place is still loading or can't be read", () => {
		const kept = { a: KEPT };
		const unread = { ...SEEN, placed: false, folder: undefined, folderPath: undefined, machine: undefined };
		assert.equal(keepFacts(kept, "a", unread), kept);
	});

	it("answers the same object when nothing changed", () => {
		const kept = { a: KEPT };
		assert.equal(keepFacts(kept, "a", SEEN), kept);
	});

	it("keeps the known branch until it is read again in the same place", () => {
		const kept = { a: KEPT };
		assert.equal(keepFacts(kept, "a", { ...SEEN, branch: undefined, branchRead: false }), kept);
	});

	it("drops the branch once read as none, or when the place changed", () => {
		const detached = keepFacts({ a: KEPT }, "a", { ...SEEN, branch: undefined });
		assert.equal(detached.a?.branch, undefined);
		const moved = keepFacts({ a: KEPT }, "a", { ...SEEN, machine: undefined, branch: undefined, branchRead: false });
		assert.equal(moved.a?.branch, undefined);
		assert.equal(moved.a?.machine, undefined);
	});

	it("keeps a session without a folder as known", () => {
		const scratch = { ...SEEN, folder: undefined, folderPath: undefined, machine: undefined, branch: undefined };
		assert.deepEqual(parseKept(JSON.stringify(keepFacts({}, "a", scratch))), { a: {} });
	});

	it("drops the oldest past the limit", () => {
		let kept: Readonly<Record<string, KeptFacts>> = {};
		for (let i = 0; i <= MAX_KEPT; i++) kept = keepFacts(kept, `s${i}`, SEEN);
		assert.equal(Object.keys(kept).length, MAX_KEPT);
		assert.equal(kept.s0, undefined);
		assert.deepEqual(kept[`s${MAX_KEPT}`], KEPT);
	});
});

describe("parseKept", () => {
	it("reads back what was kept", () => {
		assert.deepEqual(parseKept(JSON.stringify({ a: KEPT })), { a: KEPT });
	});

	it("answers nothing for a missing or broken store, and skips broken entries", () => {
		assert.deepEqual(parseKept(null), {});
		assert.deepEqual(parseKept("{"), {});
		assert.deepEqual(parseKept("[1]"), {});
		assert.deepEqual(parseKept(JSON.stringify({ a: 1, b: { folder: 2, branch: "main" } })), {
			b: { branch: "main" },
		});
	});
});
