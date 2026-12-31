import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { FALLBACK_MODELS, projectModels, resolveAcpModelId, restoreModels, splitEffortSuffix } from "../core/models.ts";

describe("projectModels", () => {
	it("publishes a 450K context window for fallback and discovered models", () => {
		const discovered = projectModels([
			{ modelId: "gemini-test", name: "Gemini Test" },
			{ modelId: "gemini-4-argon-high", name: "Gemini 4 Argon (High)" },
		]);
		for (const model of [...FALLBACK_MODELS, ...discovered]) {
			assert.partialDeepStrictEqual(model, { contextWindow: 450_000, maxTokens: 65_536 });
		}
	});

	it("keeps Flash as the conservative offline default while allowing explicit Argon selection", () => {
		assert.equal(FALLBACK_MODELS[0]?.id, "gemini-3.8-flash");
		assert.equal(
			FALLBACK_MODELS.some((model) => model.id === "gemini-4-argon"),
			true,
		);
	});

	it("lists Carbon offline with the tiers the official ACP server advertises", () => {
		const carbon = FALLBACK_MODELS.find((model) => model.id === "gemini-4-carbon");
		assert.partialDeepStrictEqual(carbon, {
			name: "Gemini 4 Carbon",
			reasoning: true,
			thinkingLevelMap: {
				low: "gemini-4-carbon-low",
				medium: "gemini-4-carbon-medium",
				high: "gemini-4-carbon-high",
				xhigh: null,
			},
		});
		assert.equal(carbon?.cost.input, 2);
	});

	for (const effort of ["low", "medium", "high"])
		it(`splits a known ${effort} suffix without truncating the base`, () => {
			assert.deepEqual(splitEffortSuffix(`gemini-hyphenated-base-${effort}`), {
				base: "gemini-hyphenated-base",
				effort,
			});
		});

	for (const id of ["gemini-base", "-low", "gemini-base-off", "gemini-base-high-extra"])
		it(`does not invent a known effort from ${id}`, () => {
			assert.equal(splitEffortSuffix(id), undefined);
		});

	it("deduplicates and rejects unsafe ids", () => {
		const models = projectModels([
			{ modelId: "gemini-a", name: "Gemini A" },
			{ modelId: "gemini-a", name: "duplicate" },
			{ modelId: "bad\nmodel", name: "bad" },
		]);
		assert.deepEqual(
			models.map((model) => model.id),
			["gemini-a"],
		);
		assert.equal(models[0]?.cost.input, 0);
	});

	it("collapses ACP effort variants into Pi reasoning levels", () => {
		const models = projectModels([
			{ modelId: "gemini-3.8-flash-high", name: "Gemini 3.8 Flash (High)" },
			{ modelId: "gemini-3.8-flash-medium", name: "Gemini 3.8 Flash (Medium)" },
			{ modelId: "gemini-3.8-flash-low", name: "Gemini 3.8 Flash (Low)" },
			{ modelId: "gemini-pro-agent", name: "Gemini 3.1 Pro (High)" },
			{ modelId: "gemini-3.1-pro-low", name: "Gemini 3.1 Pro (Low)" },
		]);

		assert.deepEqual(
			models.map((model) => model.id),
			["gemini-3.8-flash", "gemini-3.1-pro"],
		);
		assert.equal(models[0]?.thinkingLevelMap?.off, null);
		assert.equal(models[0]?.thinkingLevelMap?.medium, "gemini-3.8-flash-medium");
		assert.equal(resolveAcpModelId(models[0]!, "low"), "gemini-3.8-flash-low");
		assert.equal(resolveAcpModelId(models[0]!, "high"), "gemini-3.8-flash-high");
		assert.equal(models[1]?.thinkingLevelMap?.medium, null);
		assert.equal(resolveAcpModelId(models[1]!, "medium"), "gemini-pro-agent");
	});

	for (const effort of ["low", "medium", "high"] as const)
		it(`retains the only advertised ${effort} reasoning tier without inventing variants`, () => {
			const id = `gemini-4-argon-${effort}`;
			const models = projectModels([{ modelId: id, name: `Gemini 4 Argon (${effort})` }]);
			assert.equal(models.length, 1);
			assert.equal(models[0]?.id, id);
			assert.equal(models[0]?.reasoning, true);
			for (const level of ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const) {
				assert.equal(models[0]?.thinkingLevelMap?.[level], level === effort ? id : null);
				// Unsupported programmatic levels still select the advertised ID.
				assert.equal(resolveAcpModelId(models[0]!, level === "off" ? undefined : level), id);
			}
			assert.equal(resolveAcpModelId(models[0]!, undefined), id);
		});

	it("exposes additional Argon tiers only when the server advertises them", () => {
		const models = projectModels([
			{ modelId: "gemini-4-argon-medium", name: "Gemini 4 Argon (Medium)" },
			{ modelId: "gemini-4-argon-high", name: "Gemini 4 Argon (High)" },
		]);
		assert.deepEqual(
			models.map((model) => model.id),
			["gemini-4-argon"],
		);
		assert.equal(models[0]?.thinkingLevelMap?.low, null);
		assert.equal(resolveAcpModelId(models[0]!, "medium"), "gemini-4-argon-medium");
		assert.equal(resolveAcpModelId(models[0]!, "high"), "gemini-4-argon-high");
	});

	it("does not infer reasoning for a model without an advertised effort", () => {
		const models = projectModels([{ modelId: "gemini-unknown", name: "Gemini Unknown" }]);
		assert.equal(models[0]?.reasoning, false);
		assert.equal(models[0]?.thinkingLevelMap, undefined);
	});
});

describe("restoreModels", () => {
	const discovered = projectModels([
		{ modelId: "gemini-4-carbon-low", name: "Gemini 4 Carbon (Low)" },
		{ modelId: "gemini-4-carbon-medium", name: "Gemini 4 Carbon (Medium)" },
		{ modelId: "gemini-4-carbon-high", name: "Gemini 4 Carbon (High)" },
		{ modelId: "gemini-next-preview", name: "Gemini Next Preview" },
	]);

	it("round-trips a discovered catalog through JSON persistence", () => {
		const restored = restoreModels(JSON.parse(JSON.stringify(discovered)) as unknown[]);
		assert.deepEqual(restored, discovered);
		assert.equal(resolveAcpModelId(restored[0]!, "high"), "gemini-4-carbon-high");
		assert.partialDeepStrictEqual(restored[1], { id: "gemini-next-preview", reasoning: false });
	});

	it("rebuilds entries with current rates and limits instead of trusting stored values", () => {
		const stale = {
			...discovered[0]!,
			cost: { input: 99, output: 99, cacheRead: 99, cacheWrite: 99 },
			contextWindow: 1_000_000,
		};
		const [restored] = restoreModels([stale]);
		assert.deepEqual(restored?.cost, discovered[0]!.cost);
		assert.equal(restored?.contextWindow, discovered[0]!.contextWindow);
	});

	it("skips foreign, malformed, duplicate and tierless entries", () => {
		const carbon = discovered[0]!;
		const restored = restoreModels([
			null,
			"gemini-4-carbon",
			{ ...carbon, provider: "google" },
			{ ...carbon, api: "openai-completions" },
			{ ...carbon, id: "bad\nmodel" },
			{ ...carbon, id: 42 },
			{ ...carbon, reasoning: undefined },
			{ ...carbon, id: "gemini-tierless", thinkingLevelMap: { low: null, medium: null, high: null } },
			{ ...carbon, id: "gemini-unsafe-tier", thinkingLevelMap: { low: "bad\ntier" } },
			carbon,
			{ ...carbon, name: "duplicate" },
		]);
		assert.deepEqual(restored, [carbon]);
	});
});
