import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Question } from "@earendil-works/pi-roam/v1";
import { notifyArgs, SOUND } from "../mac-notify.ts";
import { alertsOf, allWaiting, bodyOf, reconcileInbox, titleOf, waitingSessionsOf } from "../question-alert.ts";

const QUESTION = Question.name;

describe("a pending request as an alert", () => {
	it("uses description on one line for Question and ask-next requests", () => {
		assert.equal(
			bodyOf({
				request: "r1",
				type: QUESTION,
				description: " Regole salvate.\n\tVuoi fare altro? ",
				input: { question: "ignored when description is present" },
			}),
			"Regole salvate. Vuoi fare altro?",
		);
		assert.equal(
			bodyOf({
				request: "r2",
				type: "apo.ask-next.prompts",
				description: "Pick a deploy target",
				title: "Questions",
			}),
			"Pick a deploy target",
		);
	});

	it("falls back from blank or raw-type description to input.question, title, then default text", () => {
		assert.equal(
			bodyOf({ request: "r1", type: QUESTION, input: { question: "Fallback question?" } }),
			"Fallback question?",
		);
		assert.equal(
			bodyOf({
				request: "r2",
				type: "apo.ask-next.options",
				description: "apo.ask-next.options",
				title: "Next steps",
			}),
			"Next steps",
		);
		assert.equal(
			bodyOf({
				request: "r3",
				type: "acme.polls.poll",
				description: "   ",
				title: { namespace: "acme.polls", key: "label", params: [] },
			}),
			"A session needs your input",
		);
	});

	it("cuts a long body at 160 characters and keeps the ellipsis", () => {
		const cut = bodyOf({ request: "r1", type: "apo.ask-next.prompts", description: "a ".repeat(200) });
		assert.ok(cut.length <= 160);
		assert.ok(cut.endsWith("…"));
	});

	it("formats the banner title from asker, stripping the agent suffix and generic names", () => {
		assert.equal(titleOf({ request: "r1", type: QUESTION, asker: "Fix alerts's agent" }), "Fix alerts · Needs you");
		assert.equal(titleOf({ request: "r2", type: QUESTION, asker: "Alice" }), "Alice · Needs you");
		assert.equal(titleOf({ request: "r3", type: QUESTION, asker: "Agent" }), "Needs you");
		assert.equal(titleOf({ request: "r4", type: QUESTION, asker: "Plugin" }), "Needs you");
		assert.equal(titleOf({ request: "r5", type: QUESTION }), "Needs you");
	});

	it("alerts once per actionable request of any type, in the Inbox's order", () => {
		const rows = [
			{ request: "r1", type: QUESTION, asker: "One's agent", description: "First?" },
			{ request: "r2", type: "apo.ask-next.prompts", asker: "Two's agent", description: "2 questions" },
			{ request: "r3", type: "apo.ask-next.proceed", asker: "Three's agent", description: "Deploy to staging" },
			{ request: "r4", type: "apo.ask-next.options", asker: "Four's agent", description: "Already told?" },
		];
		const alerts = alertsOf(rows, new Set(["r4"]));
		assert.deepEqual(alerts, [
			{ request: "r1", title: "One · Needs you", body: "First?" },
			{ request: "r2", title: "Two · Needs you", body: "2 questions" },
			{ request: "r3", title: "Three · Needs you", body: "Deploy to staging" },
		]);
		assert.deepEqual(alertsOf(rows, new Set(["r1", "r2", "r3", "r4"])), []);
	});

	it("extracts waiting session ids from conversation, or workspace for a legacy Question", () => {
		const sessions = waitingSessionsOf([
			{ request: "r1", type: "apo.ask-next.prompts", workspace: "ws-parent", conversation: { session: "s-1" } },
			{ request: "r2", type: "pi.things.elevation", workspace: "ws-parent", conversation: { session: "s-2" } },
			{ request: "r3", type: QUESTION, workspace: "s-3" },
			{ request: "r4", type: "acme.polls.poll", workspace: "ws-project" },
		]);
		assert.deepEqual([...sessions], ["s-1", "s-2", "s-3"]);
	});
});

describe("reconciling the Inbox across focus and reloads", () => {
	it("seeds on first read without alerting, even when unfocused", () => {
		const seen = new Set<string>();
		const rows = [{ request: "r1", type: "apo.ask-next.prompts", asker: "One's agent", description: "Old question" }];
		const first = reconcileInbox(rows, { seeded: false, seen }, false);
		assert.equal(first.seeded, true);
		assert.deepEqual(first.alerts, []);
		assert.deepEqual([...seen], ["r1"]);
	});

	it("records requests arriving while focused so a later blur does not alert retroactively", () => {
		const seen = new Set<string>();
		let seeded = false;
		({ seeded } = reconcileInbox([], { seeded, seen }, true));

		const r1 = { request: "r1", type: "apo.ask-next.prompts", asker: "One's agent", description: "Seen in focus" };
		const whileFocused = reconcileInbox([r1], { seeded, seen }, true);
		assert.deepEqual(whileFocused.alerts, []);
		assert.ok(seen.has("r1"));

		// Later unfocused read with the same request emits nothing.
		const afterBlur = reconcileInbox([r1], { seeded: whileFocused.seeded, seen }, false);
		assert.deepEqual(afterBlur.alerts, []);
	});

	it("alerts for new requests arriving while unfocused and prunes resolved ones", () => {
		const seen = new Set<string>(["r0"]);
		const r1 = { request: "r1", type: "apo.ask-next.prompts", asker: "One's agent", description: "New while away" };
		const result = reconcileInbox([r1], { seeded: true, seen }, false);
		assert.equal(seen.has("r0"), false);
		assert.deepEqual(result.alerts, [{ request: "r1", title: "One · Needs you", body: "New while away" }]);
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
