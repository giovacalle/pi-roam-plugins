// The worker's provider as Durable drives it: one call per model step, each with a signal of its own.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { Context, SimpleStreamOptions } from "@earendil-works/pi-roam/v1/worker";
import { FALLBACK_MODELS } from "../core/models.ts";
import { createWorkerProvider, type WorkerProviderBundle } from "../worker/provider.ts";
import { fakeConnections, processAlive, type Sandbox, sandbox, until } from "./helpers.ts";
import { answered, asking, ECHO, IMAGE, TEST_MODEL } from "./turns.ts";

const NEON = FALLBACK_MODELS.find(({ id }) => id === "gemini-4-neon")!;

describe("the worker's provider", () => {
	let box: Sandbox;
	let cwd: string;
	let bundle: WorkerProviderBundle;

	beforeEach(() => {
		box = sandbox();
		cwd = path.join(box.dir, "project");
		fs.mkdirSync(cwd);
		bundle = createWorkerProvider({
			connectionFactory: fakeConnections(),
			sessionStore: null,
			resolveCwd: () => cwd,
			isBuiltinTool: () => false,
		});
	});
	afterEach(async () => {
		await bundle.close();
		box.dispose();
	});

	const ask = (context: Context, options: SimpleStreamOptions = {}, model = TEST_MODEL) =>
		bundle.provider
			.streamSimple(model, context as never, {
				apiKey: "test-key",
				sessionId: "session",
				env: { PI_ROAM_ANTIGRAVITY_DATA_DIR: box.dataDir },
				...options,
			})
			.result();
	const logged = (method: string) => box.log().filter((entry) => entry.method === method);

	it("streams the agent's text, in the session's folder and with no files of the plugin's there", async () => {
		const message = await ask(asking("hello"));
		assert.equal(message.stopReason, "stop");
		assert.deepEqual(
			message.content.filter((block) => block.type === "text").map((block) => block.text),
			["Hello"],
		);
		assert.equal(logged("session/new")[0]?.cwd, cwd);
		assert.deepEqual(fs.readdirSync(cwd), []);
	});

	it("asks the agent for the model's id at the thinking level", async () => {
		await ask(asking("hello"), { reasoning: "high" }, NEON);
		assert.equal(logged("session/set_model").at(-1)?.modelId, "gemini-4-neon-high");
		await ask(asking("hello"), { reasoning: "low", sessionId: "other" }, NEON);
		assert.equal(logged("session/set_model").at(-1)?.modelId, "gemini-4-neon-low");
	});

	it("keeps a parked tool call when the first call's signal aborts after toolUse", async () => {
		const context = asking("use bridge", ECHO);
		const step = new AbortController();
		const first = await ask(context, { signal: step.signal });
		assert.equal(first.stopReason, "toolUse");
		step.abort();
		// Were the abort forwarded, the agent would hear of it well within this.
		await new Promise((resolve) => setTimeout(resolve, 200));

		const second = await ask(
			answered(context, first, () => "echo result"),
			{ signal: new AbortController().signal },
		);
		assert.equal(second.stopReason, "stop");
		assert.deepEqual(second.content, [{ type: "text", text: "echo result" }]);
		assert.equal(logged("session/prompt").length, 1, "the one ACP prompt went on");
		assert.equal(logged("session/cancel").length, 0);
		assert.equal(logged("bridge/continue").length, 1);
	});

	it("cancels the agent's prompt when the signal aborts during a step", async () => {
		const step = new AbortController();
		const answer = ask(asking("hang"), { signal: step.signal });
		await until(() => logged("session/prompt").length === 1, "the prompt to reach the agent");
		step.abort();
		assert.equal((await answer).stopReason, "aborted");
		await until(() => logged("session/cancel").length === 1, "the agent to receive the cancel");
	});

	it("sends nothing for a signal aborted beforehand", async () => {
		assert.equal((await ask(asking("hello"), { signal: AbortSignal.abort() })).stopReason, "aborted");
		assert.deepEqual(box.log(), []);
	});

	it("sends images to the agent", async () => {
		const context: Context = {
			messages: [{ role: "user", content: [{ type: "text", text: "describe" }, IMAGE], timestamp: 1 }],
		};
		assert.equal((await ask(context)).stopReason, "stop");
		const prompt = logged("session/prompt")[0]?.prompt as Array<{ type: string }>;
		assert.deepEqual(
			prompt.filter((block) => block.type === "image"),
			[IMAGE],
		);
	});

	it("shares one process between sessions unless the settings say not to", async () => {
		const pids = () => new Set(logged("session/prompt").map(({ pid }) => pid)).size;
		await ask(asking("hello"), { sessionId: "one" });
		await ask(asking("hello"), { sessionId: "two" });
		assert.equal(pids(), 1);
		await bundle.close();
		fs.rmSync(box.logFile);
		const env = { PI_ROAM_ANTIGRAVITY_DATA_DIR: box.dataDir, PI_ROAM_ANTIGRAVITY_SHARED_PROCESS: "false" };
		await ask(asking("hello"), { sessionId: "one", env });
		await ask(asking("hello"), { sessionId: "two", env });
		assert.equal(pids(), 2);
	});

	it("releases a closed session, and stops every process on close", async () => {
		await ask(asking("hello"));
		const pid = logged("session/prompt")[0]?.pid as number;
		assert.equal((await bundle.getRuntime()!.snapshot()).bindings, 1);
		await bundle.closeSession("session");
		assert.equal((await bundle.getRuntime()!.snapshot()).bindings, 0);
		await bundle.close();
		assert.equal(bundle.getRuntime(), undefined);
		await until(() => !processAlive(pid), "the agent process to stop");
	});
});
