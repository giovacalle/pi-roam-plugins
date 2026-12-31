// The Antigravity model provider on the server: sign-in flows, credential store, runtime & model catalog, quota, and authorize.

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pluginFile } from "@earendil-works/chord/plugins";
import {
	arr,
	BACKGROUND_CONTEXT,
	bool,
	type Ctx,
	constant,
	defineFacet,
	EpochMs,
	epochNow,
	epochOf,
	eq,
	type FacetHost,
	forbidden,
	int,
	invalid,
	type JsonValue,
	type MessageData,
	method,
	NO_TIME,
	nul,
	obj,
	oneOf,
	opt,
	type PersonId,
	type PiRoamPrincipal,
	PluginError,
	queries,
	query,
	reportError,
	type Static,
	str,
	union,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	DEFAULT_PROMPT_CACHE,
	ModelId,
	type ModelInfo,
	type ModelProviderInfo,
	ModelsRefreshedAt,
	PromptCache,
	ProviderId,
	type ProviderTypeId,
	SignInMethod,
} from "@earendil-works/pi-roam/v1/providers";
import { callerKey, OwnerAccess, thingServer } from "@earendil-works/pi-roam/v1/server";
import { type CredentialFlow, CredentialFlows, saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import {
	CheckSchedule,
	ModelDefinitions,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets, valueUnavailable, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { ShellVariableFollowers } from "@earendil-works/pi-roam/v1/server/shell-env";
import { ProviderKind, type QuotaSnapshot, QuotaState, RuntimeStatus, type SettingsInfo } from "./contract.ts";
import { clearAntigravityCredentials, resolveAntigravityAcpDirectory } from "./core/acp/antigravity.ts";
import { fileBackedAcpEnvironment, providerAcpDirectory } from "./core/acp/credential-storage.ts";
import { setSupervisorScript } from "./core/acp/process.ts";
import { setBundledRuntimeManifestPath } from "./core/acp/runtime-manifest.ts";
import type { AntigravityQuotaSnapshot } from "./core/acp/usage-quota.ts";
import { hasSavedGoogleLogin, isGoogleLoginMarker, newGoogleLoginMarker } from "./core/auth.ts";
import { DEFAULT_MAX_SESSIONS_PER_PROCESS } from "./core/constants.ts";
import {
	API_ID,
	DEFAULT_CONTEXT_WINDOW,
	FALLBACK_MODELS,
	PROVIDER_ID,
	projectModels,
	restoreModels,
} from "./core/models.ts";
import { AntigravityOperations } from "./core/operations.ts";
import { messages } from "./messages.ts";
import { antigravityPlugin } from "./plugin.ts";

const CHECK_MS = 4 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const DISCOVERY_TTL_MS = 24 * 60 * 60 * 1000;

const FOLLOWED_VARIABLES: string[] = ["GEMINI_API_KEY"];

const OAUTH_STARTING_TEXT = "Starting Antigravity Google login…";
const OAUTH_LINK_LABEL = "Google authorization";
const OAUTH_CALLBACK_PROMPT = "Paste the final localhost callback URL (or authorization code):";
const OAUTH_CALLBACK_PLACEHOLDER = "http://127.0.0.1:PORT/?state=…&code=…";
const API_KEY_PROMPT = "Gemini API key";
const API_KEY_PLACEHOLDER = "AIza…";
const API_KEY_VERIFYING_TEXT = "Verifying Gemini API key…";

type StoredAntigravityCredential =
	| { readonly type: "oauth"; readonly marker: string }
	| { readonly type: "api_key"; readonly key: string };

const CredentialRow = obj({
	provider: ProviderId,
	token: str(),
	method: SignInMethod,
	createdAt: EpochMs,
});

const CredentialsRows = antigravityPlugin.table("credentials", {
	version: 1,
	columns: {
		provider: ProviderId,
		token: str(),
		method: str<SignInMethod>(),
		createdAt: EpochMs,
	},
	key: ["provider"],
});

const CredentialsStore = antigravityPlugin.local("credentials", {
	version: 1,
	params: {},
	members: {
		rows: queries(CredentialRow, {
			one: obj({ provider: ProviderId }),
		}),
		get: method(obj({ provider: ProviderId }), union([CredentialRow, nul()])),
		first: method(obj({}), union([CredentialRow, nul()])),
		all: method(obj({}), arr(CredentialRow)),
		put: method(obj({ provider: ProviderId, token: str(), method: SignInMethod }), union([str(), nul()])),
		remove: method(obj({ provider: ProviderId }), union([str(), nul()])),
	},
});

const PromptCacheValue = antigravityPlugin.thingValue(ProviderKind, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

const StoredSettings = obj({
	contextWindow: int(),
	sharedProcess: bool(),
	maxSessionsPerProcess: int(),
});

const DEFAULT_SETTINGS: Static<typeof StoredSettings> = {
	contextWindow: DEFAULT_CONTEXT_WINDOW,
	sharedProcess: true,
	maxSessionsPerProcess: DEFAULT_MAX_SESSIONS_PER_PROCESS,
};

const SettingsValue = antigravityPlugin.thingValue(ProviderKind, "settings", {
	version: 1,
	schema: StoredSettings,
	empty: DEFAULT_SETTINGS,
});

const INITIAL_RUNTIME: RuntimeStatus = {
	state: "checking",
	version: "",
	updateAvailable: false,
	detail: "",
	checkedAt: NO_TIME,
};

const StoredModel = obj({
	id: str(),
	name: str(),
	reasoning: bool(),
	low: str(),
	medium: str(),
	high: str(),
	xhigh: str(),
});

const StoredQuotaBucket = obj({
	window: str(),
	remainingFraction: int(),
	resetTime: str(),
});

const StoredQuotaGroup = obj({
	displayName: str(),
	buckets: arr(StoredQuotaBucket),
});

const StoredQuotaSnapshot = obj({
	at: EpochMs,
	groups: arr(StoredQuotaGroup),
});

const StoredQuotaState = obj({
	state: oneOf("idle", "loading", "ready", "error"),
	snapshot: union([nul(), StoredQuotaSnapshot]),
	error: str(),
	at: EpochMs,
});

const INITIAL_STORED_QUOTA: Static<typeof StoredQuotaState> = {
	state: "idle",
	snapshot: null,
	error: "",
	at: NO_TIME,
};

const FoundSchema = obj({
	runtime: RuntimeStatus,
	models: arr(StoredModel),
	modelsAt: EpochMs,
	authMarker: bool(),
	hasEnvKey: bool(),
	quota: StoredQuotaState,
	contextWindow: int(),
});

const Found = antigravityPlugin.document("found", {
	version: 2,
	schema: FoundSchema,
	// Version 1 kept the followed shell variables in `env`, `GEMINI_API_KEY` included: never persist a secret.
	migrate: (old: unknown) => {
		const previous = (old ?? {}) as Record<string, unknown>;
		const { env, ...rest } = previous;
		const hasEnvKey = env !== null && typeof env === "object" && Object.keys(env).length > 0;
		return { ...rest, hasEnvKey } as unknown as Static<typeof FoundSchema>;
	},
	initial: () => ({
		runtime: INITIAL_RUNTIME,
		models: [],
		modelsAt: epochOf(0),
		authMarker: false,
		hasEnvKey: false,
		quota: INITIAL_STORED_QUOTA,
		contextWindow: DEFAULT_CONTEXT_WINDOW,
	}),
	persist: true,
	checkpointWhen: () => true,
});

const Catalog = antigravityPlugin.local("catalog", {
	version: 1,
	params: {},
	members: {
		runtime: RuntimeStatus,
		quota: QuotaState,
		rows: ModelRows,
		refreshedAt: ModelsRefreshedAt,
		authMarker: bool(),
		hasEnvKey: bool(),
		definition: method(obj({ model: ModelId }), unknown()),
		check: method(
			obj({
				force: opt(bool()),
				checkUpdate: opt(bool()),
				provider: opt(ProviderId),
			}),
			RuntimeStatus,
		),
		updateRuntime: method(obj({}), RuntimeStatus),
		refreshQuota: method(
			obj({
				provider: ProviderId,
				force: opt(bool()),
			}),
			QuotaState,
		),
		authChanged: method(obj({ resetModels: opt(bool()) }), nul()),
		setContextWindow: method(obj({ contextWindow: int() }), nul()),
	},
});

function refused(text: string, message: MessageData): PluginError {
	return new PluginError("refused", text, { message });
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function ownerOnly(person: PersonId, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const access = await ctx.get(OwnerAccess, { callerKey: callerKey({ kind: "person", person, name: "" }) });
	if (access.owner.value) return;
	throw forbidden("antigravity: only an owner can sign in or configure Antigravity", {
		message: messages.message("ownersOnly"),
	});
}

async function requireOwnerCaller(
	caller: { readonly kind: "person"; readonly person: PersonId } | { readonly kind: string },
	ctx: Ctx<PiRoamPrincipal>,
): Promise<PersonId> {
	if (caller.kind !== "person" || !("person" in caller)) {
		throw forbidden("antigravity: only an owner can sign in or configure Antigravity", {
			message: messages.message("ownersOnly"),
		});
	}
	await ownerOnly(caller.person, ctx);
	return caller.person;
}

function hasFollowedEnvKey(env: Readonly<Record<string, string>>): boolean {
	return Boolean(env.GEMINI_API_KEY?.trim());
}

function validateOAuthTokenContent(raw: unknown): string {
	if (typeof raw !== "string" || raw.trim().length === 0) {
		throw invalid("args", "antigravity: invalid OAuth token", {
			message: messages.message("invalidCredential"),
		});
	}
	try {
		const parsed = JSON.parse(raw) as { refresh_token?: unknown };
		if (typeof parsed?.refresh_token !== "string" || parsed.refresh_token.length === 0) {
			throw invalid("args", "antigravity: OAuth token is missing refresh_token", {
				message: messages.message("invalidCredential"),
			});
		}
	} catch (error) {
		if (error instanceof PluginError) throw error;
		throw invalid("args", "antigravity: invalid OAuth token JSON", {
			message: messages.message("invalidCredential"),
		});
	}
	return raw;
}

function writeOAuthTokenAtomically(dataDir: string, tokenContent: string): void {
	const dir = providerAcpDirectory(dataDir);
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	fs.chmodSync(dir, 0o700);
	const target = path.join(dir, "acp_token.json");
	const tmp = path.join(dir, `.acp_token.json.${randomUUID()}.tmp`);
	try {
		fs.writeFileSync(tmp, tokenContent, { encoding: "utf8", mode: 0o600, flag: "wx" });
		fs.chmodSync(tmp, 0o600);
		fs.renameSync(tmp, target);
	} catch (error) {
		try {
			fs.rmSync(tmp, { force: true });
		} catch {
			// Ignore cleanup failure for temporary token file.
		}
		throw error;
	}
}

function parseStoredCredential(raw: unknown): StoredAntigravityCredential {
	if (!raw || typeof raw !== "object") {
		throw invalid("args", "antigravity: invalid credential shape", {
			message: messages.message("invalidCredential"),
		});
	}
	const record = raw as Record<string, unknown>;
	if (record.type === "oauth" && typeof record.marker === "string" && isGoogleLoginMarker(record.marker)) {
		return { type: "oauth", marker: record.marker };
	}
	if (record.type === "api_key" && typeof record.key === "string" && record.key.trim().length > 0) {
		return { type: "api_key", key: record.key.trim() };
	}
	throw invalid("args", "antigravity: invalid credential shape", {
		message: messages.message("invalidCredential"),
	});
}

function prepareCredential(
	raw: unknown,
	dataDir: string,
	signal?: AbortSignal,
): {
	readonly value: StoredAntigravityCredential;
	readonly metadata: { readonly method: SignInMethod };
} {
	if (!raw || typeof raw !== "object") {
		throw invalid("args", "antigravity: invalid credential shape", {
			message: messages.message("invalidCredential"),
		});
	}
	const record = raw as Record<string, unknown>;
	if (record.type === "oauth" && typeof record.marker === "string" && isGoogleLoginMarker(record.marker)) {
		if (record.token !== undefined) {
			const tokenContent = validateOAuthTokenContent(record.token);
			signal?.throwIfAborted();
			writeOAuthTokenAtomically(dataDir, tokenContent);
		}
		return { value: { type: "oauth", marker: record.marker }, metadata: { method: "oauth" } };
	}
	const parsed = parseStoredCredential(raw);
	return { value: parsed, metadata: { method: parsed.type } };
}

function toStoredModel(model: ReturnType<typeof projectModels>[number]): Static<typeof StoredModel> {
	return {
		id: model.id,
		name: model.name,
		reasoning: model.reasoning,
		low: model.thinkingLevelMap?.low ?? "",
		medium: model.thinkingLevelMap?.medium ?? "",
		high: model.thinkingLevelMap?.high ?? "",
		xhigh: model.thinkingLevelMap?.xhigh ?? "",
	};
}

function effectiveModels(stored: readonly Static<typeof StoredModel>[], contextWindow: number) {
	const raw = stored.map((entry) => ({
		id: entry.id,
		name: entry.name,
		provider: PROVIDER_ID,
		api: API_ID,
		reasoning: entry.reasoning,
		...(entry.reasoning
			? {
					thinkingLevelMap: {
						low: entry.low || null,
						medium: entry.medium || null,
						high: entry.high || null,
						xhigh: entry.xhigh || null,
					},
				}
			: {}),
	}));
	const restored = raw.length > 0 ? restoreModels(raw) : [];
	const base = restored.length > 0 ? restored : FALLBACK_MODELS;
	return base.map((model) => ({ ...model, contextWindow }));
}

function toStoredQuotaSnapshot(snapshot: AntigravityQuotaSnapshot): Static<typeof StoredQuotaSnapshot> {
	return {
		at: epochOf(snapshot.at),
		groups: snapshot.groups.map((group) => ({
			displayName: group.displayName,
			buckets: group.buckets.map((bucket) => ({
				window: bucket.window,
				// Store basis points (0..10000) so schema uses strict int/JsonValue without float drift.
				remainingFraction: Math.round(Math.max(0, Math.min(1, bucket.remainingFraction)) * 10_000),
				resetTime: bucket.resetTime ?? "",
			})),
		})),
	};
}

function fromStoredQuotaState(stored: Static<typeof StoredQuotaState>): QuotaState {
	const snapshot: QuotaSnapshot | null =
		stored.snapshot === null
			? null
			: {
					at: stored.snapshot.at,
					groups: stored.snapshot.groups.map((group) => ({
						displayName: group.displayName,
						buckets: group.buckets.map((bucket) => ({
							window: bucket.window,
							remainingFraction: bucket.remainingFraction / 10_000,
							...(bucket.resetTime ? { resetTime: bucket.resetTime } : {}),
						})),
					})),
				};
	return {
		state: stored.state,
		snapshot,
		error: stored.error,
		at: stored.at,
	};
}

function toSettingsInfo(stored: Static<typeof StoredSettings>): SettingsInfo {
	return {
		permissions: "yolo",
		sharedProcess: stored.sharedProcess,
		maxSessionsPerProcess: stored.maxSessionsPerProcess,
		contextWindow: stored.contextWindow,
	};
}

async function resolveProviderCredential(
	provider: ProviderId | undefined,
	env: Readonly<Record<string, string>>,
	operations: AntigravityOperations,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly apiKey: string; readonly source: string } | undefined> {
	const credentials = await ctx.get(CredentialsStore, {});
	const row = provider !== undefined ? await credentials.get({ provider }, ctx) : await credentials.first({}, ctx);
	if (row !== null) {
		const secrets = await ctx.get(Secrets, {});
		let stored: StoredAntigravityCredential | undefined;
		try {
			stored = await withSecret(
				secrets,
				{ thing: row.provider, token: row.token },
				(bytes) => parseStoredCredential(JSON.parse(Buffer.from(bytes).toString("utf8"))),
				ctx,
			);
		} catch (error) {
			if (!valueUnavailable(error)) throw error;
		}
		if (stored !== undefined) {
			if (stored.type === "oauth") {
				if (!isGoogleLoginMarker(stored.marker) || !hasSavedGoogleLogin(operations.dataDir)) return undefined;
				return { apiKey: stored.marker, source: "Google OAuth" };
			}
			return { apiKey: stored.key, source: "Gemini API key" };
		}
	}
	const envKey = env.GEMINI_API_KEY?.trim();
	if (envKey) return { apiKey: envKey, source: "GEMINI_API_KEY" };
	return undefined;
}

function serveCredentialsStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(CredentialsStore, (_params, self) => {
		const rows = self.table(CredentialsRows);
		const secrets = self.get(Secrets, {});
		self.open(
			async (ctx) => {
				for await (const { provider, token } of rows.rows(query(CredentialsRows), ctx)) {
					if (token !== "") await secrets.keepOnly({ thing: provider, tokens: [token] }, ctx);
					else await secrets.keepOnly({ thing: provider }, ctx);
				}
			},
			() => {},
		);
		return {
			rows: self.queries(
				rows,
				{
					map: ({ provider, token, method: signInMethod, createdAt }) => ({
						provider,
						token,
						method: signInMethod,
						createdAt,
					}),
					reads: ["provider", "token", "method", "createdAt"],
				},
				{
					one: ({ provider }: { provider: ProviderId }) =>
						query(CredentialsRows).where((row) => eq(row.provider, provider)),
				},
			),
			get: ({ provider }, ctx) => self.tx(async (tx) => (await tx.get(rows, { provider })) ?? null, ctx),
			first: async (_args, ctx) => {
				for await (const row of rows.rows(query(CredentialsRows), ctx)) {
					return row;
				}
				return null;
			},
			all: async (_args, ctx) => {
				const found: Array<Static<typeof CredentialRow>> = [];
				for await (const row of rows.rows(query(CredentialsRows), ctx)) {
					found.push({ provider: row.provider, token: row.token, method: row.method, createdAt: row.createdAt });
				}
				return found;
			},
			put: ({ provider, token, method: signInMethod }, ctx) =>
				self.tx(async (tx) => {
					const existing = await tx.get(rows, { provider });
					const createdAt = epochNow();
					if (existing === undefined) {
						tx.put(rows, { provider, token, method: signInMethod, createdAt });
						return null;
					}
					tx.update(rows, { provider }, { token, method: signInMethod, createdAt });
					return existing.token === token ? null : existing.token;
				}, ctx),
			remove: ({ provider }, ctx) =>
				self.tx(async (tx) => {
					const existing = await tx.get(rows, { provider });
					if (existing === undefined) return null;
					tx.delete(rows, { provider });
					return existing.token;
				}, ctx),
		};
	});
}

function serveCatalog(
	host: FacetHost<PiRoamPrincipal>,
	operations: AntigravityOperations,
	followedEnv: Record<string, string>,
): void {
	host.serve(Catalog, (_params, self) => {
		const found = self.document(Found);
		const schedule = new CheckSchedule();
		let checking: Promise<void> | undefined;
		let forcedCheck: Promise<unknown> | undefined;
		let updating: Promise<RuntimeStatus> | undefined;
		let recheckNeeded = false;
		let closing = false;
		/** The live check context, for work rescheduled from outside a caller's call (the registry's answer). */
		let live: Ctx<PiRoamPrincipal> | undefined;
		const isAborted = (ctx: Ctx<PiRoamPrincipal>): boolean => closing || ctx.abortSignal?.aborted === true;

		const executeCheck = async (
			ctx: Ctx<PiRoamPrincipal>,
			options: { readonly force: boolean; readonly checkUpdate: boolean; readonly provider?: ProviderId },
		): Promise<RuntimeStatus> => {
			if (isAborted(ctx)) return found.value.runtime;
			const snapshotEnv = { ...followedEnv };
			const hasEnvKey = hasFollowedEnvKey(snapshotEnv);
			const now = epochNow();
			const authMarker = hasSavedGoogleLogin(operations.dataDir);

			let runtime: RuntimeStatus;
			try {
				if (!operations.usesNativeCli) {
					await operations.ensureRuntime();
				}
				if (isAborted(ctx)) return found.value.runtime;
				const setup = operations.runtimeSetupStatus();
				let updateAvailable = setup.updateAvailable;
				let detail = setup.installed ? "" : "Antigravity ACP runtime is not installed.";
				if (!operations.usesNativeCli) {
					// Never the network: other operations wait for this check. `check` refreshes the registry's saved answer.
					const update = await operations.checkRuntimeUpdate(false);
					updateAvailable = update.updateAvailable;
					if (setup.installed && update.approvalPending) {
						detail = `Antigravity ACP ${update.latestVersion} is out, not in this plugin's bundled list yet.`;
					}
				}
				if (isAborted(ctx)) return found.value.runtime;
				runtime = {
					state: setup.installed ? "ready" : "missing",
					version: setup.installedVersion ?? setup.launch?.source ?? "",
					updateAvailable,
					detail,
					checkedAt: now,
				};
			} catch (error) {
				if (isAborted(ctx)) return found.value.runtime;
				let version = "";
				let updateAvailable = false;
				try {
					const setup = operations.runtimeSetupStatus();
					version = setup.installedVersion ?? "";
					updateAvailable = setup.updateAvailable;
				} catch {
					// Ignore secondary inspection errors.
				}
				runtime = {
					state: "failed",
					version,
					updateAvailable,
					detail: errorMessage(error),
					checkedAt: now,
				};
				await self.tx(async (tx) => {
					const draft = await tx.draft(found);
					draft.runtime = runtime;
					draft.authMarker = authMarker;
					draft.hasEnvKey = hasEnvKey;
				}, ctx);
				schedule.dueIn(RETRY_MS);
				if (options.force && !options.checkUpdate) throw error;
				return runtime;
			}

			const credential = await resolveProviderCredential(options.provider, snapshotEnv, operations, ctx);
			if (isAborted(ctx)) return found.value.runtime;
			const current = found.value;
			const stale =
				current.models.length === 0 || current.modelsAt === 0 || Date.now() - current.modelsAt >= DISCOVERY_TTL_MS;
			const shouldDiscover = credential !== undefined && ((options.force && !options.checkUpdate) || stale);

			let discoveredModels: Static<typeof StoredModel>[] | undefined;
			let discoveredAt: EpochMs | undefined;
			let discoveryFailed = false;

			if (shouldDiscover && runtime.state === "ready") {
				try {
					const raw = await operations.discoverModels(credential.apiKey, { signal: ctx.abortSignal });
					if (isAborted(ctx)) return found.value.runtime;
					const projected = projectModels(raw);
					if (projected.length > 0) {
						discoveredModels = projected.map(toStoredModel);
						discoveredAt = epochNow();
					} else if (options.force && !options.checkUpdate) {
						throw refused("antigravity: discovery returned no models", messages.message("noModelsDiscovered"));
					}
				} catch (error) {
					if (isAborted(ctx)) return found.value.runtime;
					discoveryFailed = true;
					if (options.force && !options.checkUpdate) {
						await self.tx(async (tx) => {
							const draft = await tx.draft(found);
							draft.runtime = runtime;
							draft.authMarker = authMarker;
							draft.hasEnvKey = hasEnvKey;
						}, ctx);
						schedule.dueIn(RETRY_MS);
						throw error;
					}
					reportError("antigravity: model discovery failed", error, ctx);
				}
			} else if (options.force && !options.checkUpdate && credential === undefined) {
				await self.tx(async (tx) => {
					const draft = await tx.draft(found);
					draft.runtime = runtime;
					draft.authMarker = authMarker;
					draft.hasEnvKey = hasEnvKey;
				}, ctx);
				throw refused("antigravity: sign in before refreshing models", messages.message("signInAgainRequired"));
			}

			if (isAborted(ctx)) return found.value.runtime;
			await self.tx(async (tx) => {
				const draft = await tx.draft(found);
				draft.runtime = runtime;
				draft.authMarker = authMarker;
				draft.hasEnvKey = hasEnvKey;
				if (discoveredModels !== undefined && discoveredAt !== undefined) {
					draft.models = discoveredModels;
					draft.modelsAt = discoveredAt;
				}
			}, ctx);

			schedule.dueIn(runtime.state === "ready" && !discoveryFailed ? CHECK_MS : RETRY_MS);
			return runtime;
		};

		const runBackgroundCheck = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			if (isAborted(ctx)) return;
			if (updating || forcedCheck) {
				recheckNeeded = true;
				await (updating ?? forcedCheck)?.catch(() => undefined);
				// The deferred check runs once the lock clears: nothing else would pick the flag up.
				return runBackgroundCheck(ctx);
			}
			if (checking) {
				recheckNeeded = true;
				return checking;
			}
			const work = (async () => {
				do {
					recheckNeeded = false;
					if (updating || forcedCheck || isAborted(ctx)) return;
					try {
						await executeCheck(ctx, { force: false, checkUpdate: false });
					} catch (error) {
						if (isAborted(ctx)) return;
						reportError("antigravity: check failed", error, ctx);
						schedule.dueIn(RETRY_MS);
					}
				} while (recheckNeeded && !updating && !forcedCheck && !isAborted(ctx));
			})();
			checking = work.finally(() => {
				checking = undefined;
			});
			return checking;
		};

		const rows = modelRows(
			self,
			self.derive([found], ([state]): ModelInfo[] =>
				effectiveModels(state.models, state.contextWindow).map((model) => modelInfo(model)),
			),
		);

		self.contribute(ShellVariableFollowers, [
			{
				follower: antigravityPlugin.id("variables"),
				names: constant(FOLLOWED_VARIABLES),
				changed: async (name, value, ctx) => {
					if (value === undefined || value.trim() === "") delete followedEnv[name];
					else followedEnv[name] = value.trim();
					if (isAborted(ctx)) return;
					await self.tx(async (tx) => {
						const draft = await tx.draft(found);
						draft.hasEnvKey = hasFollowedEnvKey(followedEnv);
					}, ctx);
					await runBackgroundCheck(ctx);
				},
				notFollowed: async (names, ctx) => {
					for (const name of names) delete followedEnv[name];
					if (isAborted(ctx)) return;
					await self.tx(async (tx) => {
						const draft = await tx.draft(found);
						draft.hasEnvKey = hasFollowedEnvKey(followedEnv);
					}, ctx);
					await runBackgroundCheck(ctx);
				},
			},
		]);

		self.onLive((ctx) => {
			closing = false;
			live = ctx;
			ctx.abortSignal?.addEventListener(
				"abort",
				() => {
					closing = true;
					void operations.close();
				},
				{ once: true },
			);
			// A quota check cut short by a page closing must not leave "loading" stored for good.
			if (found.value.quota.state === "loading") {
				void self
					.tx(async (tx) => {
						const draft = await tx.draft(found);
						if (draft.quota.state === "loading") draft.quota = { ...draft.quota, state: "idle", error: "" };
					}, ctx)
					.catch(() => undefined);
			}
			schedule.dueIn(0);
			return schedule.run(() => runBackgroundCheck(ctx), ctx);
		});

		return {
			runtime: self.derive([found], ([state]) => state.runtime),
			quota: self.derive([found], ([state]) => fromStoredQuotaState(state.quota)),
			rows,
			refreshedAt: self.derive(
				[found],
				([state]): ModelsRefreshedAt =>
					state.modelsAt === 0 ? { kind: "never" } : { kind: "refreshed", at: state.modelsAt },
			),
			authMarker: self.derive([found], ([state]) => state.authMarker),
			hasEnvKey: self.derive([found], ([state]) => state.hasEnvKey),
			definition: async ({ model }) => {
				const state = found.value;
				const match = effectiveModels(state.models, state.contextWindow).find((entry) => entry.id === model);
				return match ? modelDefinition(match) : null;
			},
			check: async ({ force = false, checkUpdate = false, provider }, ctx) => {
				if (force) {
					// "Check runtime" refreshes the official registry answer in the background: a slow registry delays
					// neither this check nor anything else; a check started when the answer arrives shows it.
					if (checkUpdate && !operations.usesNativeCli) {
						void operations
							.checkRuntimeUpdate(true)
							.catch(() => undefined)
							.then((answer) => {
								if (closing || answer?.officialChecked !== true) return;
								const current = live;
								if (current === undefined || current.abortSignal?.aborted === true) {
									schedule.dueIn(0);
									return;
								}
								void (async () => {
									// Only a working runtime shows the pending line; a failed repair install waits for its retry.
									while (updating || checking || forcedCheck) {
										await (updating ?? checking ?? forcedCheck)?.catch(() => undefined);
									}
									if (closing || current.abortSignal?.aborted === true) return;
									if (found.value.runtime.state !== "ready") return;
									await runBackgroundCheck(current);
								})().catch(() => undefined);
							});
					}
					while (updating || checking || forcedCheck) {
						await (updating ?? checking ?? forcedCheck)?.catch(() => undefined);
						if (isAborted(ctx)) return found.value.runtime;
					}
					const work = executeCheck(ctx, { force: true, checkUpdate, provider });
					const tracked = work.finally(() => {
						if (forcedCheck === tracked) forcedCheck = undefined;
					});
					forcedCheck = tracked;
					return tracked;
				}
				await runBackgroundCheck(ctx);
				return found.value.runtime;
			},
			updateRuntime: async (_args, ctx) => {
				if (updating) return updating;
				let shouldReschedule = false;
				const work = (async (): Promise<RuntimeStatus> => {
					while (checking || forcedCheck) {
						await (checking ?? forcedCheck)?.catch(() => undefined);
						if (isAborted(ctx)) return found.value.runtime;
					}
					if (isAborted(ctx)) return found.value.runtime;
					const current = found.value.runtime;
					await self.tx(async (tx) => {
						const draft = await tx.draft(found);
						draft.runtime = { ...current, state: "updating", detail: "" };
					}, ctx);
					try {
						const updated = await operations.updateRuntime();
						const runtime: RuntimeStatus = {
							state: "ready",
							version: updated.version,
							updateAvailable: false,
							detail: "",
							checkedAt: epochNow(),
						};
						if (!isAborted(ctx)) {
							await self.tx(async (tx) => {
								const draft = await tx.draft(found);
								draft.runtime = runtime;
							}, ctx);
							shouldReschedule = true;
						}
						return runtime;
					} catch (error) {
						const failed: RuntimeStatus = {
							state: "failed",
							version: current.version,
							updateAvailable: current.updateAvailable,
							detail: errorMessage(error),
							checkedAt: epochNow(),
						};
						if (!isAborted(ctx)) {
							await self.tx(async (tx) => {
								const draft = await tx.draft(found);
								draft.runtime = failed;
							}, ctx);
							if (recheckNeeded) shouldReschedule = true;
						}
						return failed;
					}
				})();
				const tracked = work.finally(() => {
					if (updating === tracked) updating = undefined;
					// Also after a caller disconnected: the live check reconciles "updating" and the version shown.
					if (shouldReschedule || !closing) schedule.dueIn(0);
				});
				updating = tracked;
				return tracked;
			},
			refreshQuota: async ({ provider, force = false }, ctx) => {
				const credential = await resolveProviderCredential(provider, followedEnv, operations, ctx);
				if (credential === undefined) {
					const errorState: Static<typeof StoredQuotaState> = {
						state: "error",
						snapshot: null,
						error: "Sign in to Antigravity to check usage quota.",
						at: NO_TIME,
					};
					await self.tx(async (tx) => {
						const draft = await tx.draft(found);
						draft.quota = errorState;
					}, ctx);
					return fromStoredQuotaState(errorState);
				}
				const previous = found.value.quota;
				await self.tx(async (tx) => {
					const draft = await tx.draft(found);
					draft.quota = { ...previous, state: "loading", error: "" };
				}, ctx);
				try {
					const raw = await operations.quota(credential.apiKey, { force, signal: ctx.abortSignal });
					const snapshot = toStoredQuotaSnapshot(raw);
					const ready: Static<typeof StoredQuotaState> = {
						state: "ready",
						snapshot,
						error: "",
						at: snapshot.at,
					};
					// Written under the server's own context: a caller closing its page must not leave "loading" stored.
					await self
						.tx(async (tx) => {
							const draft = await tx.draft(found);
							draft.quota = ready;
						}, BACKGROUND_CONTEXT)
						.catch(() => undefined);
					return fromStoredQuotaState(ready);
				} catch (error) {
					const failed: Static<typeof StoredQuotaState> = {
						state: "error",
						snapshot: null,
						error: errorMessage(error),
						at: NO_TIME,
					};
					await self
						.tx(async (tx) => {
							const draft = await tx.draft(found);
							draft.quota = failed;
						}, BACKGROUND_CONTEXT)
						.catch(() => undefined);
					return fromStoredQuotaState(failed);
				}
			},
			authChanged: async ({ resetModels = false }, ctx) => {
				if (isAborted(ctx)) return null;
				const authMarker = hasSavedGoogleLogin(operations.dataDir);
				await self.tx(async (tx) => {
					const draft = await tx.draft(found);
					draft.authMarker = authMarker;
					draft.quota = INITIAL_STORED_QUOTA;
					if (resetModels) draft.modelsAt = epochOf(0);
				}, ctx);
				schedule.dueIn(0);
				return null;
			},
			setContextWindow: async ({ contextWindow }, ctx) => {
				await self.tx(async (tx) => {
					const draft = await tx.draft(found);
					draft.contextWindow = contextWindow;
				}, ctx);
				return null;
			},
		};
	});
}

function antigravitySignInFlow(operations: AntigravityOperations): CredentialFlow {
	return {
		flow: flowOf(ProviderKind),
		failures: "own",
		methods: [
			{ method: "oauth", label: messages.message("signInGoogle") },
			{ method: "api_key", label: messages.message("signInGeminiKey") },
		],
		run: async (interaction, { method: chosen }, ctx) => {
			// When invoked directly with a person principal (e.g. tests), enforce owner-only here.
			// When invoked through Auth's CredentialSignIns, ctx.principal is the server host;
			// owner-only is always enforced at adoption in making() and signInAgain().
			if (ctx.principal?.kind === "person") {
				await ownerOnly(ctx.principal.person, ctx);
			} else if (ctx.principal?.kind !== "server") {
				throw forbidden("antigravity: only an owner can sign in to Antigravity", {
					message: messages.message("ownersOnly"),
				});
			}

			if (chosen === "oauth") {
				interaction.notify({ type: "progress", message: OAUTH_STARTING_TEXT });
				const tempGeminiHome = fs.realpathSync(
					fs.mkdtempSync(path.join(os.tmpdir(), "pi-roam-antigravity-oauth-")),
				);
				fs.chmodSync(tempGeminiHome, 0o700);
				try {
					await operations.loginGoogle({
						geminiHome: tempGeminiHome,
						signal: interaction.signal,
						alwaysRelay: true,
						onProgress: (message) => interaction.notify({ type: "progress", message }),
						manualInteraction: {
							showAuthorizationUrl: (url, instructions) =>
								interaction.notify({
									type: "info",
									message: instructions,
									links: [{ url, label: OAUTH_LINK_LABEL }],
								}),
							promptForCallback: (signal) =>
								interaction.prompt({
									type: "manual_code",
									message: OAUTH_CALLBACK_PROMPT,
									placeholder: OAUTH_CALLBACK_PLACEHOLDER,
									signal,
								}),
						},
					});
					const tokenPath = path.join(
						resolveAntigravityAcpDirectory(fileBackedAcpEnvironment(tempGeminiHome)),
						"acp_token.json",
					);
					const token = fs.readFileSync(tokenPath, "utf8");
					return { type: "oauth", marker: newGoogleLoginMarker(), token } as JsonValue;
				} finally {
					fs.rmSync(tempGeminiHome, { recursive: true, force: true });
				}
			}

			if (chosen === "api_key") {
				const rawKey = await interaction.prompt({
					type: "secret",
					message: API_KEY_PROMPT,
					placeholder: API_KEY_PLACEHOLDER,
					signal: interaction.signal,
				});
				const key = rawKey.trim();
				if (!key) {
					throw invalid("args", "Gemini API key cannot be empty.");
				}
				interaction.notify({ type: "progress", message: API_KEY_VERIFYING_TEXT });
				await operations.verifyApiKey(key, {
					signal: interaction.signal,
					onProgress: (message) => interaction.notify({ type: "progress", message }),
				});
				return { type: "api_key", key } as JsonValue;
			}

			throw invalid("args", `antigravity: unknown sign-in method ${chosen}`);
		},
	};
}

export default defineFacet((host, self) => {
	setSupervisorScript(pluginFile("supervisor.mjs"));
	setBundledRuntimeManifestPath(pluginFile("runtime-manifest.json"));
	const operations = new AntigravityOperations();
	const followedEnv: Record<string, string> = {};
	const flow = flowOf(ProviderKind);

	// The server's own subprocesses (discovery, quota, login) stop with the facet: its live context's abort ends them.
	serveCredentialsStore(host);
	serveCatalog(host, operations, followedEnv);
	self.contribute(CredentialFlows, [antigravitySignInFlow(operations)]);

	thingServer(host, ProviderKind, {
		policy: { restrict: {} },
		values: [PromptCacheValue, SettingsValue],
		implement: ({ thing: provider, caller, self: thingSelf }) => {
			const credentials = thingSelf.get(CredentialsStore, {});
			const catalog = thingSelf.get(Catalog, {});
			const promptCache = PromptCacheValue.at(thingSelf, provider);
			const settingsValue = SettingsValue.at(thingSelf, provider);
			const row = thingSelf.liveQuery(credentials.rows.one, { provider }, { first: 1 });

			return {
				info: thingSelf.derive(
					[row, catalog.authMarker, catalog.hasEnvKey],
					([{ rows }, authMarker, hasEnvKey]): ModelProviderInfo => {
						const found = rows[0];
						if (found !== undefined) {
							return {
								providerType: PROVIDER_ID as ProviderTypeId,
								providerName: "Antigravity",
								method: found.method,
								status: found.method === "oauth" ? (authMarker ? "signedIn" : "signInAgain") : "signedIn",
								catalog: { kind: "listed" },
							};
						}
						if (hasEnvKey) {
							return {
								providerType: PROVIDER_ID as ProviderTypeId,
								providerName: "Antigravity",
								method: "api_key",
								status: "signedIn",
								catalog: { kind: "listed" },
							};
						}
						return {
							providerType: PROVIDER_ID as ProviderTypeId,
							providerName: "Antigravity",
							method: "oauth",
							status: "signInAgain",
							catalog: { kind: "listed" },
						};
					},
				),
				models: thingSelf.list("models", catalog.rows).value,
				modelsRefreshedAt: thingSelf.derive([catalog.refreshedAt], ([at]) => at),
				promptCache: promptCache.value,
				setPromptCache: async (change, ctx) => {
					await requireOwnerCaller(caller, ctx);
					return setPromptCache(promptCache, change, ctx);
				},
				runtime: thingSelf.derive([catalog.runtime], ([value]) => value),
				quota: thingSelf.derive([catalog.quota], ([value]) => value),
				settings: thingSelf.derive([settingsValue.value], ([stored]) => toSettingsInfo(stored)),
				authorize: async (_args, ctx) => {
					const resolved = await resolveProviderCredential(provider, followedEnv, operations, ctx);
					if (resolved === undefined) {
						throw refused(
							"Antigravity: sign in again before running requests.",
							messages.message("signInAgainRequired"),
						);
					}
					const currentSettings = settingsValue.value.value;
					return {
						auth: { apiKey: resolved.apiKey },
						env: {
							PI_ROAM_ANTIGRAVITY_DATA_DIR: operations.dataDir,
							PI_ROAM_ANTIGRAVITY_SHARED_PROCESS: currentSettings.sharedProcess ? "1" : "0",
							PI_ROAM_ANTIGRAVITY_MAX_SESSIONS: String(currentSettings.maxSessionsPerProcess),
						},
						source: resolved.source,
					};
				},
				signInAgain: async ({ attempt }, ctx) => {
					const person = await requireOwnerCaller(caller, ctx);
					const { token, metadata } = await saveSignInCredential(
						{ person, attempt, flow, thing: provider, binding: "unbound" },
						(raw) => prepareCredential(raw, operations.dataDir, ctx.abortSignal),
						ctx,
					);
					const previous = await credentials.put({ provider, token, method: metadata.method }, ctx);
					if (previous !== null) {
						await (await ctx.get(Secrets, {})).remove({ thing: provider, token: previous }, ctx);
					}
					operations.clearQuotaCache();
					await catalog.authChanged({ resetModels: true }, ctx);
					return null;
				},
				refreshModels: async (_args, ctx) => {
					await requireOwnerCaller(caller, ctx);
					await catalog.check({ force: true, checkUpdate: false, provider }, ctx);
					return null;
				},
				refreshQuota: async ({ force }, ctx) => {
					await requireOwnerCaller(caller, ctx);
					return catalog.refreshQuota({ provider, force }, ctx);
				},
				updateRuntime: async (_args, ctx) => {
					await requireOwnerCaller(caller, ctx);
					return catalog.updateRuntime({}, ctx);
				},
				checkRuntime: async (_args, ctx) => {
					await requireOwnerCaller(caller, ctx);
					return catalog.check({ force: true, checkUpdate: true, provider }, ctx);
				},
				updateSettings: async ({ contextWindow, sharedProcess }, ctx) => {
					await requireOwnerCaller(caller, ctx);
					let committed: Static<typeof StoredSettings> = settingsValue.value.value;
					await settingsValue.update((current) => {
						committed = {
							contextWindow: contextWindow ?? current.contextWindow,
							sharedProcess: sharedProcess ?? current.sharedProcess,
							maxSessionsPerProcess: current.maxSessionsPerProcess,
						};
						return committed;
					}, ctx);
					if (contextWindow !== undefined) {
						await catalog.setContextWindow({ contextWindow }, ctx);
					}
					return toSettingsInfo(committed);
				},
			};
		},
		making: async ({ thing: provider, input, by }, ctx) => {
			if (by.kind !== "person" || by.person === undefined) {
				throw forbidden("antigravity: only an owner can create Antigravity", {
					message: messages.message("ownersOnly"),
				});
			}
			await ownerOnly(by.person, ctx);
			if (input.attempt === undefined) {
				throw invalid("args", "antigravity: a finished sign-in attempt is required", {
					message: messages.message("noAttempt"),
				});
			}
			const { token, metadata } = await saveSignInCredential(
				{ person: by.person, attempt: input.attempt, flow, thing: provider, binding: "unbound" },
				(raw) => prepareCredential(raw, operations.dataDir, ctx.abortSignal),
				ctx,
			);
			const previous = await (await ctx.get(CredentialsStore, {})).put(
				{ provider, token, method: metadata.method },
				ctx,
			);
			if (previous !== null) {
				await (await ctx.get(Secrets, {})).remove({ thing: provider, token: previous }, ctx);
			}
			operations.clearQuotaCache();
			await (await ctx.get(Catalog, {})).authChanged({ resetModels: true }, ctx);
		},
		deleted: async (provider, ctx) => {
			const credentials = await ctx.get(CredentialsStore, {});
			const previous = await credentials.remove({ provider }, ctx);
			if (previous !== null) {
				await (await ctx.get(Secrets, {})).remove({ thing: provider, token: previous }, ctx);
			}
			// The Google token lives in the server's own folder, not in Secrets: when the last Google-signed-in
			// provider goes, forget it too, so a removed provider leaves no working login behind.
			const remaining = await credentials.all({}, ctx);
			if (!remaining.some((row) => row.method === "oauth")) {
				clearAntigravityCredentials(providerAcpDirectory(operations.dataDir));
			}
			operations.clearQuotaCache();
			await (await ctx.get(Catalog, {})).authChanged({ resetModels: false }, ctx);
		},
	});

	self.contribute(ModelDefinitions, [
		{
			kind: ProviderKind.name,
			definition: async (_provider, model, ctx) => {
				const answer = await (await ctx.get(Catalog, {})).definition({ model }, ctx);
				return (answer ?? undefined) as JsonValue | undefined;
			},
			typed: async () => [],
		},
	]);
});
