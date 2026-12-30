import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { folderName, titleText, whereText } from "../facts.ts";

describe("the lines in the chat's tab", () => {
	it("names a folder by its last part, on either kind of path", () => {
		assert.equal(folderName("/Users/me/repos/pi-chat/"), "pi-chat");
		assert.equal(folderName("C:\\work\\site"), "site");
	});

	it("says nothing for a folder Pi Roam made for a session without one", () => {
		assert.equal(folderName(undefined), undefined);
		assert.equal(folderName("/Users/me/Library/Pi/scratch/01a2c442"), undefined);
	});

	it("puts the folder before the session's name", () => {
		assert.equal(titleText("pi-chat", "Fix the login"), "pi-chat/Fix the login");
		assert.equal(titleText(undefined, "Fix the login"), "Fix the login");
	});

	it("leaves out the machine or the branch it doesn't know, and its dash", () => {
		assert.equal(whereText("box-b", "main"), "mini - main");
		assert.equal(whereText("box-b", undefined), "box-b");
		assert.equal(whereText(undefined, undefined), undefined);
	});
});
