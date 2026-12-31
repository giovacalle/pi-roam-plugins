import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";
import { parseUsageQuota } from "../core/acp/usage-quota.ts";
import { containing } from "./helpers.ts";

const reply = fs.readFileSync(new URL("./usage-reply.md", import.meta.url), "utf8");
const now = 1_800_000_000_000;
const unavailable = (line: string) =>
	`### Session Usage\n- **Session total:** data not available yet\n\n### Quota Limits\n${line}`;

describe("parseUsageQuota", () => {
	it("reads every group from the server's /usage reply", () => {
		assert.deepEqual(parseUsageQuota(reply, now), {
			at: now,
			groups: [
				{
					displayName: "Gemini Models",
					buckets: [
						{ window: "weekly", remainingFraction: 0.75, resetTime: "2026-01-12T18:00:00.000Z" },
						{ window: "5h", remainingFraction: 0.9, resetTime: "2026-01-08T04:30:00.000Z" },
					],
				},
				{
					displayName: "Claude and GPT models",
					buckets: [
						{ window: "weekly", remainingFraction: 0.6, resetTime: "2026-01-14T09:15:00.000Z" },
						{ window: "5h", remainingFraction: 1, resetTime: "2026-01-08T06:45:00.000Z" },
					],
				},
				{
					displayName: "Gemini 4 Argon",
					buckets: [{ window: "weekly", remainingFraction: 0.4, resetTime: "2026-01-13T12:00:00.000Z" }],
				},
			],
		});
	});

	it("keeps a group without active limits and buckets without a reset", () => {
		const text = unavailable(
			"- **Gemini Models**\n  - **Daily Cap:** 50% remaining\n- **Other**\n  - No active bucket limits",
		);
		assert.deepEqual(parseUsageQuota(text, now), {
			at: now,
			groups: [
				{ displayName: "Gemini Models", buckets: [{ window: "Daily Cap", remainingFraction: 0.5 }] },
				{ displayName: "Other", buckets: [] },
			],
		});
	});

	it("rejects replies without quota groups", () => {
		assert.throws(
			() => parseUsageQuota(unavailable("- Unable to retrieve quota status (backend unavailable)"), now),
			containing("Unable to retrieve quota status (backend unavailable)"),
		);
		assert.throws(
			() => parseUsageQuota(unavailable("- Not applicable for current authentication method."), now),
			containing("Not applicable for current authentication method."),
		);
		assert.throws(() => parseUsageQuota("Hello", now), containing("no quota groups"));
	});
});
