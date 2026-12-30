import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Question, sessionOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { allWaiting, waitingSessions } from "../waiting-sessions.ts";

const workspace = (name: string) => name as WorkspaceId;

describe("the sessions waiting on a question", () => {
	it("names the session each Question is asked in, from the conversation or else its workspace", () => {
		const requests = [
			{
				type: Question.name,
				workspace: workspace("ws-1"),
				conversation: { session: sessionOf(workspace("ws-1")) },
			},
			{ type: Question.name, workspace: workspace("ws-2") },
			{ type: "acme.polls.poll", workspace: workspace("ws-3") },
		];
		assert.deepEqual([...waitingSessions(requests)], [sessionOf(workspace("ws-1")), sessionOf(workspace("ws-2"))]);
	});

	it("names none when nothing waits", () => {
		assert.deepEqual([...waitingSessions([])], []);
	});
});

describe("the Inbox's pages", () => {
	it("reads page after page from the cursor, and nothing on a failed page", async () => {
		const asked: (string | undefined)[] = [];
		const rows = await allWaiting<string>(async (after) => {
			asked.push(after);
			return after === undefined ? { rows: [], next: "r1" } : { rows: [], next: undefined };
		});
		assert.deepEqual(asked, [undefined, "r1"]);
		assert.deepEqual(rows, []);
		assert.equal(await allWaiting<string>(async () => undefined), undefined);
	});
});
