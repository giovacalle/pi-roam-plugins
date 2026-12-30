// Shapes Pi Roam provider auth into the JSON payload handed to `usage.py` on stdin.

export type ProviderAuth = {
	readonly auth: {
		readonly apiKey?: string;
	};
};

export type UsageCredentials = {
	readonly openrouter?: { readonly key: string };
	readonly chatgpt?: { readonly access: string };
};

export type BuiltInProviderType = "openrouter" | "openai-codex";

export type AuthorizeProvider = (providerType: BuiltInProviderType) => Promise<ProviderAuth | undefined>;

/**
 * Resolves OpenRouter and ChatGPT credentials through `authorize`, isolating failures per provider so one broken,
 * missing, or custom-configured provider never drops the other.
 */
export async function usageCredentialsOf(authorize: AuthorizeProvider): Promise<UsageCredentials> {
	const [openrouterKey, chatgptAccess] = await Promise.all([
		apiKeyOf(() => authorize("openrouter")),
		apiKeyOf(() => authorize("openai-codex")),
	]);
	return {
		...(openrouterKey !== undefined ? { openrouter: { key: openrouterKey } } : {}),
		...(chatgptAccess !== undefined ? { chatgpt: { access: chatgptAccess } } : {}),
	};
}

async function apiKeyOf(resolve: () => Promise<ProviderAuth | undefined>): Promise<string | undefined> {
	try {
		const key = (await resolve())?.auth.apiKey;
		return typeof key === "string" && key.trim() !== "" ? key : undefined;
	} catch {
		return undefined;
	}
}
