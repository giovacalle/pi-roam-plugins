import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hashBytes } from "../hash.ts";
import { planSave } from "../save-plan.ts";

const ONE = hashBytes(new TextEncoder().encode("one\n"));
const TWO = hashBytes(new TextEncoder().encode("two\n"));

describe("planSave", () => {
	it("writes when the file on disk is still the one the edits started from", () => {
		assert.equal(planSave(ONE, ONE), "write");
	});

	it("is a conflict when someone else wrote the file since it was read", () => {
		assert.equal(planSave(TWO, ONE), "conflict");
	});

	it("is a conflict when the file was deleted since it was read", () => {
		assert.equal(planSave(undefined, ONE), "conflict");
	});

	it("writes a new file only while nothing is there", () => {
		assert.equal(planSave(undefined, ""), "write");
		assert.equal(planSave(ONE, ""), "conflict");
	});

	it("never writes on a base it cannot match", () => {
		assert.equal(planSave(ONE, ""), "conflict");
		assert.equal(planSave(undefined, ""), "write");
	});
});

describe("hashBytes", () => {
	it("names bytes by their SHA-256, lower case hex", () => {
		assert.equal(hashBytes(new Uint8Array()), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
		assert.notEqual(ONE, TWO);
	});
});
