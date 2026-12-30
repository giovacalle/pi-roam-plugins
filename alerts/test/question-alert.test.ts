import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Question } from "@earendil-works/pi-roam/v1";
import { notifyArgs, SOUND } from "../mac-notify.ts";
import { alertsOf, allWaiting, questionOf } from "../question-alert.ts";

const QUESTION = Question.name;

describe("a pending request as an alert", () => {
	it("tells the question of a Question, on one line", () => {
		assert.equal(
			questionOf({ request: "r1", type: QUESTION, input: { question: " Regole salvate.\n\tVuoi fare altro? " } }),
			"Regole salvate. Vuoi fare altro?",
		);
	});

	it("cuts a long question and keeps the ellipsis", () => {
		const cut = questionOf({ request: "r1", type: QUESTION, input: { question: "a ".repeat(200) } });
		assert.ok(cut !== undefined && cut.length <= 160);
		assert.ok(cut.endsWith("…"));
	});

	it("says nothing of another kind of request", () => {
		assert.equal(questionOf({ request: "r1", type: "acme.polls.poll", input: { question: "hi" } }), undefined);
	});

	it("alerts once per request, in the Inbox's order, with a word for a question without words", () => {
		const rows = [
			{ request: "r1", type: QUESTION, input: { question: "First?" } },
			{ request: "r2", type: "acme.polls.poll", input: { question: "Ignored?" } },
			{ request: "r3", type: QUESTION, input: {} },
			{ request: "r4", type: QUESTION, input: { question: "Already told?" } },
		];
		const alerts = alertsOf(rows, new Set(["r4"]));
		assert.deepEqual(alerts, [
			{ request: "r1", title: "Waiting for an answer", body: "First?" },
			{ request: "r3", title: "Waiting for an answer", body: "A session is waiting for your answer" },
		]);
		assert.deepEqual(alertsOf(rows, new Set(["r1", "r3", "r4"])), []);
	});
});

describe("the macOS banner", () => {
	it("carries the words as arguments, never inside the script", () => {
		const title = 'He said "now"';
		const body = "$(rm -rf ~) 'quoted' \\";
		const args = notifyArgs(title, body);
		assert.deepEqual(args, ["-e", args[1], "--", title, body]);
		assert.ok(args[1]?.includes(`sound name "${SOUND}"`));
		assert.ok(!args[1]?.includes(title));
		assert.ok(!args[1]?.includes(body));
	});
});

describe("the Inbox's pages", () => {
	it("asks again from the cursor until the Inbox has no more", async () => {
		const asked: (string | undefined)[] = [];
		const rows = await allWaiting<string>(async (after) => {
			asked.push(after);
			return after === undefined
				? { rows: [{ request: "r1", type: QUESTION, input: {} }], next: "r1" }
				: { rows: [{ request: "r2", type: QUESTION, input: {} }] };
		});
		assert.deepEqual(asked, [undefined, "r1"]);
		assert.deepEqual(
			rows?.map((row) => row.request),
			["r1", "r2"],
		);
	});

	it("gives nothing when a page could not be read, or its cursor does not move", async () => {
		assert.equal(await allWaiting<string>(async () => undefined), undefined);
		assert.deepEqual(await allWaiting<string>(async (after) => ({ rows: [], next: after ?? "stuck" })), []);
	});
});
