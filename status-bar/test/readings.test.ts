import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { creditLeft, gigabytes, levelOf, percent, shortWindows, span } from "../format.ts";
import { machineLoadOf, machinesOf, usageOf } from "../readings.ts";

const MACHINE = `host=box-a
ncpu=4
memtotal=8000000000
memused=2000000000
load=0.10 0.20 0.30
up=90000
cpu=12.5
`;

describe("a machine's answer", () => {
	it("becomes its load", () => {
		assert.deepEqual(machineLoadOf(MACHINE), {
			host: "box-a",
			cores: 4,
			cpu: 12.5,
			memoryUsed: 2_000_000_000,
			memoryTotal: 8_000_000_000,
			load: "0.10 0.20 0.30",
			uptimeSeconds: 90_000,
		});
	});

	it("is refused with a number missing or empty, never shown as zero", () => {
		assert.throws(() => machineLoadOf(MACHINE.replace("cpu=12.5", "")), /no cpu/);
		assert.throws(() => machineLoadOf(MACHINE.replace("cpu=12.5", "cpu=")), /no cpu/);
	});
});

describe("the machines of the footer", () => {
	it("puts this machine first, then what the config names, once each", () => {
		assert.deepEqual(machinesOf(JSON.stringify({ machines: ["box-a", "local", "box-a", "box-b"] })), [
			"local",
			"box-a",
			"box-b",
		]);
	});

	it("is this machine alone without a config, and refuses a config that is not JSON", () => {
		assert.deepEqual(machinesOf(""), ["local"]);
		assert.deepEqual(machinesOf("{}"), ["local"]);
		assert.deepEqual(machinesOf(JSON.stringify({ machines: [null, 7, ""] })), ["local"]);
		assert.throws(() => machinesOf("{"), /status-bar\.json is not valid JSON/);
	});
});

describe("the usage script's answer", () => {
	it("keeps windows, notes and errors, also of a provider that could not be read", () => {
		const answer = usageOf(
			JSON.stringify({
				providers: {
					"claude-bridge": { at: 5, windows: [{ name: "5h", used: 0.41, resetsAt: 9 }] },
					openrouter: { at: 5, windows: [], note: "$30.55 left · $31.93 this month" },
					antigravity: { error: "timed out" },
				},
			}),
		);
		assert.deepEqual(answer, [
			{ id: "claude-bridge", at: 5, windows: [{ name: "5h", used: 0.41, estimated: false, resetsAt: 9 }] },
			{ id: "openrouter", at: 5, windows: [], note: "$30.55 left · $31.93 this month" },
			{ id: "antigravity", windows: [], error: "timed out" },
		]);
		assert.equal(creditLeft(answer[1]!), "$30.55 left");
	});
});

describe("the footer's words", () => {
	it("pairs the five hours and the week of one group", () => {
		const window = (name: string, group: string) => ({ name, group, used: 0.5, estimated: false });
		const all = [window("5h", "Other"), window("7d", "Gemini Models"), window("5h", "Gemini Models")];
		assert.deepEqual(shortWindows(all, "Gemini Models"), [all[2], all[1]]);
		assert.deepEqual(shortWindows([window("30d", "Other")]), [window("30d", "Other")]);
	});

	it("says levels, spans, sizes and guesses", () => {
		assert.deepEqual([0.59, 0.6, 0.85].map(levelOf), ["normal", "warn", "high"]);
		assert.deepEqual(
			[12, 187, 3180].map((minutes) => span(minutes * 60_000)),
			["12m", "3h07m", "2d5h"],
		);
		assert.deepEqual(
			[3.25, 16].map((gb) => gigabytes(gb * 2 ** 30)),
			["3.3", "16"],
		);
		assert.equal(percent({ name: "5h", used: 0, estimated: true }), "~0%");
	});
});
