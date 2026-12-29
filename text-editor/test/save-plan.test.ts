import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hashBytes } from "../hash.ts";
import { afterSaved } from "../save-merge.ts";
import { type Current, planSave } from "../save-plan.ts";

const ONE = hashBytes(new TextEncoder().encode("one\n"));
const TWO = hashBytes(new TextEncoder().encode("two\n"));

const bytes = (hash: string): Current => ({ kind: "bytes", hash });
const MISSING: Current = { kind: "missing" };
const HUGE: Current = { kind: "unreadable" };

describe("planSave", () => {
	it("writes when the file on disk is still the one the edits started from", () => {
		assert.equal(planSave(bytes(ONE), ONE), "write");
	});

	it("is a conflict when someone else wrote the file since it was read", () => {
		assert.equal(planSave(bytes(TWO), ONE), "conflict");
	});

	it("is a conflict when the file was deleted since it was read", () => {
		assert.equal(planSave(MISSING, ONE), "conflict");
	});

	it("writes a new file only while nothing is there", () => {
		assert.equal(planSave(MISSING, ""), "write");
		assert.equal(planSave(bytes(ONE), ""), "conflict");
	});

	it("never writes over a file whose bytes can't be compared (too large)", () => {
		assert.equal(planSave(HUGE, ONE), "conflict");
		assert.equal(planSave(HUGE, ""), "conflict");
	});
});

describe("afterSaved", () => {
	const open = {
		kind: "open" as const,
		value: "typed during the save\n",
		saved: "what was read\n",
		path: "/tmp/a.txt",
		base: "old-base",
		encoding: "utf-8" as const,
		eol: "lf" as const,
		size: 10,
		mtimeMs: 100,
	};

	it("moves the baseline to what was written and keeps what the person typed meanwhile", () => {
		const next = afterSaved(open, "what was read\n", { base: "new-base", size: 15, mtimeMs: 200 });
		assert.equal(next.value, "typed during the save\n");
		assert.equal(next.saved, "what was read\n");
		assert.equal(next.base, "new-base");
		assert.equal(next.size, 15);
		assert.equal(next.mtimeMs, 200);
	});

	it("is clean when nothing was typed meanwhile", () => {
		const next = afterSaved({ ...open, value: "what was read\n" }, "what was read\n", {
			base: "new-base",
			size: 15,
			mtimeMs: 200,
		});
		assert.equal(next.value, next.saved);
	});
});

describe("hashBytes", () => {
	it("names bytes by their SHA-256, lower case hex", () => {
		assert.equal(hashBytes(new Uint8Array()), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
		assert.notEqual(ONE, TWO);
	});
});
