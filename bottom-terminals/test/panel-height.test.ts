import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_HEIGHT, MIN_CHAT, MIN_HEIGHT, roomOf, shownHeight } from "../panel-height.ts";

describe("the bottom panel's height", () => {
	it("keeps the person's height when it fits the frame", () => {
		assert.equal(shownHeight(300, roomOf(800)), 300);
	});

	it("stays within its own limits", () => {
		assert.equal(shownHeight(20, roomOf(800)), MIN_HEIGHT);
		assert.equal(shownHeight(5000, roomOf(5000)), MAX_HEIGHT);
	});

	it("leaves the chat its room when the frame is short", () => {
		assert.equal(roomOf(420), 420 - MIN_CHAT);
		assert.equal(shownHeight(400, roomOf(420)), 420 - MIN_CHAT);
		assert.equal(roomOf(200), MIN_HEIGHT);
	});
});
