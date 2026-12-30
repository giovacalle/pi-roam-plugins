import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type BuiltInProviderType, usageCredentialsOf } from "../credentials.ts";

describe("the usage credentials payload", () => {
	it("maps openrouter apiKey to key and openai-codex apiKey to access", async () => {
		const payload = await usageCredentialsOf(async (providerType) => {
			if (providerType === "openrouter") return { auth: { apiKey: "sk-or-123" } };
			return { auth: { apiKey: "eyJ.chatgpt.jwt" } };
		});
		assert.deepEqual(payload, {
			openrouter: { key: "sk-or-123" },
			chatgpt: { access: "eyJ.chatgpt.jwt" },
		});
	});

	it("skips a provider whose authorize throws while keeping the other", async () => {
		const payload = await usageCredentialsOf(async (providerType) => {
			if (providerType === "openrouter") throw new Error("pi.providers.needs-model");
			return { auth: { apiKey: "eyJ.chatgpt.jwt" } };
		});
		assert.deepEqual(payload, { chatgpt: { access: "eyJ.chatgpt.jwt" } });

		const other = await usageCredentialsOf(async (providerType) => {
			if (providerType === "openai-codex") throw new Error("sign in again");
			return { auth: { apiKey: "sk-or-456" } };
		});
		assert.deepEqual(other, { openrouter: { key: "sk-or-456" } });
	});

	it("omits providers with missing, empty, or blank apiKey", async () => {
		const cases: readonly Record<BuiltInProviderType, { readonly auth: { readonly apiKey?: string } } | undefined>[] =
			[
				{ openrouter: undefined, "openai-codex": undefined },
				{ openrouter: { auth: {} }, "openai-codex": { auth: { apiKey: "" } } },
				{ openrouter: { auth: { apiKey: "   \t\n" } }, "openai-codex": { auth: { apiKey: "   " } } },
			];
		for (const replies of cases) {
			const payload = await usageCredentialsOf(async (providerType) => replies[providerType]);
			assert.deepEqual(payload, {});
		}
	});
});
