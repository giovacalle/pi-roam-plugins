import assert from "node:assert/strict";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { type Context, normalizeContext } from "@earendil-works/pi-roam/v1/worker";
import { AntigravityAcpConnection } from "../core/acp/connection.ts";
import { AcpSessionStore } from "../core/acp/session-store.ts";
import { AntigravityRuntime, PERMISSION_RESULT_KIND, PERMISSION_TOOL_NAME } from "../worker/runtime.ts";
import type { PiEventWriter } from "../worker/stream/pi-events.ts";
import { FAKE_AGENT, fakeConnections, processAlive, type Sandbox, sandbox, until } from "./helpers.ts";
import { answered, asking, ECHO, IMAGE, TEST_MODEL as model, toolCalls } from "./turns.ts";

const KEY = { apiKey: "test-key" };

async function eventsOf(writer: PiEventWriter) {
	const events = [];
	for await (const event of writer.stream) events.push(event);
	return events;
}

describe("AntigravityRuntime", () => {
	let box: Sandbox;
	const running: AntigravityRuntime[] = [];

	beforeEach(() => {
		box = sandbox();
	});
	afterEach(async () => {
		await Promise.all(running.splice(0).map((runtime) => runtime.close()));
		box.dispose();
	});

	function start(
		scenario = "default",
		mode: "yolo" | "default" = "yolo",
		store?: AcpSessionStore,
		factory = fakeConnections(scenario),
	): AntigravityRuntime {
		const runtime = new AntigravityRuntime(factory, mode, store);
		running.push(runtime);
		return runtime;
	}
	const prompts = () => box.log().filter(({ method }) => method === "session/prompt");
	const cancels = () => box.log().filter(({ method }) => method === "session/cancel");

	it("discovers and runs models on a config-options-only ACP server", async () => {
		const runtime = start("config-options");
		assert.deepEqual(await runtime.discoverModels("test-key"), [
			{ modelId: "auto", name: "Auto" },
			{ modelId: "gemini-test", name: "Gemini Test" },
		]);
		const message = await runtime.stream(model, asking("hello"), { ...KEY, sessionId: "modern" }).stream.result();
		assert.equal(message.stopReason, "stop");
		assert.equal((await runtime.snapshot()).processes[0]?.modelId, "gemini-test");
	});

	it("maps a complete ACP turn into balanced Pi events and keeps the process for the next turn", async () => {
		const runtime = start();
		const context: Context = { systemPrompt: "Be useful", ...asking("hello") };
		const events = await eventsOf(runtime.stream(model, context, { ...KEY, sessionId: "pi-session" }));
		assert.deepEqual(
			events.map((event) => event.type),
			["start", "thinking_start", "thinking_delta", "thinking_end", "text_start", "text_delta", "text_end", "done"],
		);
		const done = events.at(-1);
		assert.ok(done?.type === "done");
		assert.partialDeepStrictEqual(done.message, {
			usage: { input: 7, output: 3, totalTokens: 10 },
			rawStopReason: "end_turn",
		});
		const [first] = (await runtime.snapshot()).processes;
		assert.partialDeepStrictEqual(first, { modelId: "gemini-test", alive: true, confirmedPermissionMode: "yolo" });

		const next: Context = {
			...context,
			messages: [...context.messages, done.message, { role: "user", content: "second turn", timestamp: 2 }],
		};
		const second = runtime.stream({ ...model, id: "auto" }, next, { ...KEY, sessionId: "pi-session" });
		assert.equal((await second.stream.result()).stopReason, "stop");
		assert.partialDeepStrictEqual((await runtime.snapshot()).processes[0], {
			generation: first?.generation,
			modelId: "auto",
		});
	});

	it("restores a persisted ACP session across runtime restarts", async () => {
		const store = new AcpSessionStore(path.join(box.dir, "sessions.json"));
		const context = asking("first");
		const before = start("default", "yolo", store);
		const message = await before.stream(model, context, { ...KEY, sessionId: "persisted" }).stream.result();
		await before.close();

		const after = start("default", "yolo", store);
		const next: Context = {
			messages: [...context.messages, message, { role: "user", content: "second", timestamp: 2 }],
		};
		assert.equal(
			(await after.stream(model, next, { ...KEY, sessionId: "persisted" }).stream.result()).stopReason,
			"stop",
		);
		assert.equal((await after.snapshot()).processes[0]?.restored, true);
	});

	it("starts a new ACP session when Pi rewrites the history", async () => {
		const runtime = start();
		const options = { ...KEY, sessionId: "rewind" };
		await runtime.stream(model, asking("original"), options).stream.result();
		const generation = (await runtime.snapshot()).processes[0]?.generation;
		const rewritten: Context = {
			messages: [
				{ role: "user", content: "changed", timestamp: 1 },
				{ role: "user", content: "continue", timestamp: 2 },
			],
		};
		await runtime.stream(model, rewritten, options).stream.result();
		assert.notEqual((await runtime.snapshot()).processes[0]?.generation, generation);
	});

	it("starts a new ACP session when the instructions change", async () => {
		const runtime = start();
		const options = { ...KEY, sessionId: "instructions" };
		const context = normalizeContext({ systemPrompt: "Original instructions", ...asking("hello") });
		const message = await runtime.stream(model, context, options).stream.result();
		const generation = (await runtime.snapshot()).processes[0]?.generation;
		const changed = normalizeContext({
			messages: [
				...context.messages,
				message,
				{ role: "system", content: "Updated instructions", timestamp: 2 },
				{ role: "user", content: "continue", timestamp: 3 },
			],
		});
		assert.equal((await runtime.stream(model, changed, options).stream.result()).stopReason, "stop");
		assert.notEqual((await runtime.snapshot()).processes[0]?.generation, generation);
	});

	it("parks a permission request and resumes it from a Pi tool result", async () => {
		const runtime = start("default", "default");
		const options = { ...KEY, sessionId: "permission" };
		const context = asking("request permission");
		const first = await runtime.stream(model, context, options).stream.result();
		const [call] = toolCalls(first);
		assert.ok(call);
		assert.deepEqual(
			runtime.getPermission(call.id)?.options.map((option) => option.kind),
			["allow_once", "reject_once"],
		);
		const resumed: Context = {
			messages: [
				...context.messages,
				first,
				{
					role: "toolResult",
					toolCallId: call.id,
					toolName: PERMISSION_TOOL_NAME,
					content: [{ type: "text", text: "Rejected" }],
					details: {
						kind: PERMISSION_RESULT_KIND,
						requestId: call.id,
						optionId: "reject-once",
						cancelled: false,
					},
					isError: false,
					timestamp: 2,
				},
			],
		};
		const second = await runtime.stream(model, resumed, options).stream.result();
		assert.deepEqual(second.content, [{ type: "text", text: "Decision: selected" }]);
		assert.equal(runtime.getPermission(call.id), undefined);
	});

	it("answers a parked MCP call with Pi's tool result, inside the same ACP prompt", async () => {
		const runtime = start();
		const context = asking("use bridge", ECHO);
		const first = await runtime.stream(model, context, KEY).stream.result();
		assert.equal(first.stopReason, "toolUse");
		assert.partialDeepStrictEqual(toolCalls(first), [{ name: "echo", arguments: { text: "from gemini" } }]);

		const second = await runtime
			.stream(
				model,
				answered(context, first, () => "echo result"),
				KEY,
			)
			.stream.result();
		assert.equal(second.stopReason, "stop");
		assert.deepEqual(second.content, [{ type: "text", text: "echo result" }]);
		assert.equal(prompts().length, 1);
		assert.equal(cancels().length, 0);
	});

	for (const order of ["parallel", "parallel reversed"]) {
		it(`batches ${order} MCP calls into one Pi tool turn`, async () => {
			const runtime = start();
			const options = { ...KEY, sessionId: "parallel" };
			const context = asking(`use bridge ${order}`, ECHO);
			const first = await runtime.stream(model, context, options).stream.result();
			// Concurrent MCP clients may finish their handshakes in either order.
			assert.deepEqual(
				toolCalls(first)
					.map((call) => call.arguments.text)
					.sort(),
				["first", "second"],
			);
			const next = answered(context, first, (call) => `result-${call.arguments.text}`);
			const second = await runtime.stream(model, next, options).stream.result();
			assert.deepEqual(second.content, [{ type: "text", text: "result-first,result-second" }]);
		});
	}

	it("sends the images of a user message to the agent", async () => {
		const runtime = start();
		const context: Context = {
			messages: [{ role: "user", content: [{ type: "text", text: "describe" }, IMAGE], timestamp: 1 }],
		};
		const message = await runtime.stream(model, context, KEY).stream.result();
		assert.equal(message.stopReason, "stop");
		const sent = prompts()[0]?.prompt as Array<{ type: string }>;
		assert.deepEqual(
			sent.filter((block) => block.type === "image"),
			[IMAGE],
		);
	});

	it("fails the turn when agy answers with its quota notice", async () => {
		const runtime = start("quota-exhausted");
		const message = await runtime.stream(model, asking("hello"), KEY).stream.result();
		assert.equal(message.stopReason, "error");
		assert.match(message.errorMessage ?? "", /quota/iu);
	});

	it("fails the turn when agy answers that the input is too long, but not when a model quotes it", async () => {
		const runtime = start();
		const refused = await runtime.stream(model, asking("overflow reply"), KEY).stream.result();
		assert.equal(refused.stopReason, "error");
		assert.match(refused.errorMessage ?? "", /exceeds the maximum number of tokens/u);
		const quoted = await runtime.stream(model, asking("overflow reply metered"), KEY).stream.result();
		assert.equal(quoted.stopReason, "stop");
	});

	it("cancels an ACP prompt and keeps its process", async () => {
		const prompting = Promise.withResolvers<void>();
		const runtime = start("default", "yolo", undefined, (options) => {
			const connection = new AntigravityAcpConnection({
				...options,
				command: process.execPath,
				args: [FAKE_AGENT, "default"],
			});
			const prompt = connection.prompt.bind(connection);
			connection.prompt = (...args) => {
				prompting.resolve();
				return prompt(...args);
			};
			return connection;
		});
		const controller = new AbortController();
		const writer = runtime.stream(model, asking("hang"), {
			...KEY,
			sessionId: "abort",
			signal: controller.signal,
		});
		await prompting.promise;
		controller.abort();
		assert.partialDeepStrictEqual((await eventsOf(writer)).at(-1), { type: "error", reason: "aborted" });
		assert.equal((await runtime.snapshot()).processes[0]?.alive, true);
		await until(() => cancels().length === 1, "the agent to receive the cancel");
	});

	it("cancels the turn that continues after a tool result", async () => {
		const runtime = start();
		const context = asking("use bridge delayed", ECHO);
		const options = { ...KEY, sessionId: "continuation" };
		const first = await runtime.stream(model, context, options).stream.result();
		const controller = new AbortController();
		const second = runtime.stream(
			model,
			answered(context, first, () => "result"),
			{
				...options,
				signal: controller.signal,
			},
		);
		setTimeout(() => controller.abort(), 30);
		assert.partialDeepStrictEqual((await eventsOf(second)).at(-1), { type: "error", reason: "aborted" });
	});

	it("stops its agent process on close", async () => {
		const runtime = start();
		await runtime.stream(model, asking("hello"), KEY).stream.result();
		const pid = prompts()[0]?.pid as number;
		assert.equal(processAlive(pid), true);
		await runtime.close();
		await until(() => !processAlive(pid), "the agent process to stop");
	});
});
