import fs from "node:fs";
import path from "node:path";
import type { InitializeResponse } from "@agentclientprotocol/sdk/unstable";

import {
	type AntigravityAuthHealth,
	clearAntigravityCredentials,
	inspectAntigravityAuth,
	removeConversation,
	resolveAntigravityAcpDirectory,
} from "./acp/antigravity.ts";
import { AntigravityAcpConnection, type AntigravityConnectionOptions } from "./acp/connection.ts";
import { fileBackedAcpEnvironment, providerAcpDirectory, providerAcpEnvironment } from "./acp/credential-storage.ts";
import { AntigravityAcpError, abortError, errorMessage } from "./acp/errors.ts";
import { HeadlessOAuthRelay, shouldUseHeadlessOAuth } from "./acp/headless-oauth.ts";
import { NATIVE_AUTH_GUIDANCE, resolveNativeAgy } from "./acp/native-cli.ts";
import { type AcpModelInfo, sessionModels } from "./acp/session-state.ts";
import {
	checkAntigravityAcpUpdate,
	ensureAntigravityAcpReady,
	inspectRuntimeSetup,
	type RuntimeSetupStatus,
	type RuntimeUpdateStatus,
	updateAntigravityAcpRuntime,
} from "./acp/setup.ts";
import { type AntigravityQuotaSnapshot, parseUsageQuota } from "./acp/usage-quota.ts";
import { credentialIdentity, hasSavedGoogleLogin, isGoogleLoginMarker } from "./auth.ts";
import type { RuntimeUpdateMode } from "./constants.ts";
import { dataDir as currentDataDir, utilityCwd } from "./paths.ts";

const QUOTA_CACHE_MS = 60_000;
const QUOTA_TIMEOUT_MS = 30_000;

export type AntigravityConnectionFactory = (options: AntigravityConnectionOptions) => AntigravityAcpConnection;

export interface ManualGoogleLoginInteraction {
	showAuthorizationUrl: (url: string, instructions: string) => void;
	promptForCallback: (signal: AbortSignal, redirectUrl: string) => Promise<string>;
	/** Always use the loopback OAuth relay instead of gating on `shouldUseHeadlessOAuth()`. */
	alwaysRelay?: boolean;
}

export interface AntigravityOperationsOptions {
	/** Explicit data dir override. When omitted, reads the module-level `dataDir()` from `core/paths.ts`. */
	dataDir?: string;
	/** Injectable connection factory (primarily for tests using fake-agent.mjs). */
	connectionFactory?: AntigravityConnectionFactory;
	/** Whether to run `ensureAntigravityAcpReady()` before spawning. Defaults to `connectionFactory === undefined`. */
	ensureAgent?: boolean;
	/** Native CLI path override. Defaults to `process.env.AGY_ACP_CLI`. */
	nativeCliPath?: string;
	/** Runtime update mode for `ensureRuntime` / `runtimeSetupStatus`. Defaults to `"automatic"`. */
	updateMode?: RuntimeUpdateMode;
	/** Optional guard invoked before opening an ACP connection. */
	beforeConnect?: () => void;
	/** Optional observer notified whenever an operation opens an ACP connection. */
	onConnection?: (connection: AntigravityAcpConnection) => void;
	/** Optional hook called at the start of `loginGoogle` to clear active bindings and credentials. */
	onBeforeLogin?: () => Promise<void>;
}

export interface LoginGoogleOptions {
	signal?: AbortSignal;
	onProgress?: (message: string) => void;
	manualInteraction?: ManualGoogleLoginInteraction;
	/** Always use the headless OAuth relay whenever `manualInteraction` is provided (default: `true`). */
	alwaysRelay?: boolean;
	/** Optional isolated GEMINI_HOME override so login does not touch the live profile until adopted. */
	geminiHome?: string;
}

export interface VerifyApiKeyOptions {
	signal?: AbortSignal;
	onProgress?: (message: string) => void;
}

export interface DiscoverModelsOptions {
	signal?: AbortSignal;
}

export interface QuotaOptions {
	signal?: AbortSignal;
	/** Bypass the 60-second quota cache and fetch a fresh snapshot. */
	force?: boolean;
}

export class AntigravityOperations {
	private readonly configuredDataDir: string | undefined;
	private readonly connectionFactory: AntigravityConnectionFactory;
	private readonly ensureAgent: boolean;
	private readonly nativeCliPath: string | undefined;
	private readonly updateMode: RuntimeUpdateMode;
	private readonly beforeConnect: (() => void) | undefined;
	private readonly onConnection: ((connection: AntigravityAcpConnection) => void) | undefined;
	private readonly onBeforeLogin: (() => Promise<void>) | undefined;
	private readonly activeConnections = new Set<AntigravityAcpConnection>();
	private disposed = false;
	private closePromise: Promise<void> | undefined;
	private epoch = 0;
	private quotaCache: { credentialId: string; snapshot: AntigravityQuotaSnapshot } | undefined;
	private quotaInFlight:
		| { epoch: number; credentialId: string; snapshot: Promise<AntigravityQuotaSnapshot> }
		| undefined;

	constructor(options: AntigravityOperationsOptions = {}) {
		this.configuredDataDir = options.dataDir;
		this.connectionFactory =
			options.connectionFactory ?? ((connectionOptions) => new AntigravityAcpConnection(connectionOptions));
		this.ensureAgent = options.ensureAgent ?? options.connectionFactory === undefined;
		this.nativeCliPath = options.nativeCliPath ?? process.env.AGY_ACP_CLI;
		this.updateMode = options.updateMode ?? "automatic";
		this.beforeConnect = options.beforeConnect;
		this.onConnection = options.onConnection;
		this.onBeforeLogin = options.onBeforeLogin;
	}

	get usesNativeCli(): boolean {
		return this.nativeCliPath !== undefined;
	}

	get dataDir(): string {
		return this.configuredDataDir ?? currentDataDir();
	}

	async discoverModels(apiKey: string | undefined, options: DiscoverModelsOptions = {}): Promise<AcpModelInfo[]> {
		const effectiveKey = this.usesNativeCli ? undefined : apiKey;
		const { signal } = options;
		this.assertActive();
		const epoch = this.epoch;
		if (signal?.aborted) throw abortError();
		if (this.ensureAgent && !this.usesNativeCli) await this.ensureRuntime();
		if (signal?.aborted) throw abortError();
		this.assertEpoch(epoch);
		const cwd = utilityCwd(this.configuredDataDir);
		const connection = this.createConnection({ cwd }, effectiveKey);
		let sessionId: string | undefined;
		try {
			const initialize = await connection.initialize(signal);
			this.assertEpoch(epoch);
			await authenticateForCredential(connection, initialize, effectiveKey, signal);
			this.assertEpoch(epoch);
			const session = await connection.newSession(cwd, signal);
			sessionId = session.sessionId;
			this.assertEpoch(epoch);
			return sessionModels(session)?.availableModels ?? [];
		} finally {
			await connection.close();
			forgetThrowawaySession(connection, sessionId, this.configuredDataDir);
		}
	}

	/** Live quota from agy's own `/usage`, which answers without model inference. */
	async quota(apiKey: string | undefined, options: QuotaOptions = {}): Promise<AntigravityQuotaSnapshot> {
		if (this.usesNativeCli) {
			throw new AntigravityAcpError(
				"protocol",
				"Quota is not available through native agy ACP. Check usage in agy.",
			);
		}
		this.assertActive();
		const { signal, force = false } = options;
		if (signal?.aborted) throw abortError();
		const credentialId = credentialIdentity(apiKey);
		if (
			!force &&
			this.quotaCache?.credentialId === credentialId &&
			Date.now() - this.quotaCache.snapshot.at < QUOTA_CACHE_MS
		) {
			return this.quotaCache.snapshot;
		}
		const epoch = this.epoch;
		if (force || this.quotaInFlight?.epoch !== epoch || this.quotaInFlight.credentialId !== credentialId) {
			const request = {
				epoch,
				credentialId,
				snapshot: this.fetchQuota(apiKey)
					.then((snapshot) => {
						if (this.epoch === epoch && this.quotaInFlight === request)
							this.quotaCache = { credentialId, snapshot };
						return snapshot;
					})
					.finally(() => {
						if (this.quotaInFlight === request) this.quotaInFlight = undefined;
					}),
			};
			this.quotaInFlight = request;
		}
		const shared = this.quotaInFlight.snapshot;
		if (!signal) return shared;
		// One caller's abort must not cancel the request other callers share.
		return new Promise((resolve, reject) => {
			const onAbort = () => reject(abortError());
			signal.addEventListener("abort", onAbort, { once: true });
			shared.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
		});
	}

	async loginGoogle(options: LoginGoogleOptions = {}): Promise<void> {
		if (this.usesNativeCli) throw new AntigravityAcpError("auth", NATIVE_AUTH_GUIDANCE);
		this.assertActive();
		const { signal, onProgress, manualInteraction, geminiHome: geminiHomeOverride } = options;
		signal?.throwIfAborted();
		const epoch = this.epoch;
		const env = { ...process.env };
		delete env.GEMINI_API_KEY;
		const alwaysRelay = options.alwaysRelay ?? manualInteraction?.alwaysRelay ?? true;
		const useManualOAuth = manualInteraction !== undefined && (alwaysRelay || shouldUseHeadlessOAuth());
		const relay = useManualOAuth ? new HeadlessOAuthRelay(env) : undefined;
		const targetAcpDir = geminiHomeOverride
			? resolveAntigravityAcpDirectory(fileBackedAcpEnvironment(geminiHomeOverride))
			: providerAcpDirectory(this.configuredDataDir);
		let connection: AntigravityAcpConnection | undefined;
		try {
			if (this.ensureAgent) await this.ensureRuntime(onProgress);
			this.assertEpoch(epoch);
			signal?.throwIfAborted();
			// An explicit login must not authenticate by silently reusing the old account.
			// When logging into an isolated temporary GEMINI_HOME, leave the live profile untouched until adopted.
			if (geminiHomeOverride) {
				clearAntigravityCredentials(targetAcpDir);
			} else if (this.onBeforeLogin) {
				await this.onBeforeLogin();
			} else {
				this.clearQuotaCache();
				clearAntigravityCredentials(targetAcpDir);
			}
			signal?.throwIfAborted();
			const loginEpoch = this.epoch;
			const cwd = geminiHomeOverride ? isolatedUtilityCwd(geminiHomeOverride) : utilityCwd(this.configuredDataDir);
			connection = this.createConnection({ cwd, env: relay?.env ?? env }, undefined, geminiHomeOverride);
			const initialize = await connection.initialize(signal);
			this.assertEpoch(loginEpoch);
			const method = initialize.authMethods?.find((candidate) =>
				/log\s*in\s+with\s+google|google\s+account|oauth-personal/iu.test(`${candidate.id} ${candidate.name}`),
			);
			if (!method) throw new AntigravityAcpError("auth", "Antigravity ACP did not advertise Google login");
			const authentication = connection.authenticate(
				{ methodId: method.id },
				signal,
				relay ? 10 * 60_000 : undefined,
			);
			void authentication.catch(() => undefined);
			if (relay && manualInteraction) {
				const captured = await raceAuthentication(relay.waitForAuthorization(signal), authentication);
				if (!captured.authenticated) {
					const instructions =
						"Open this URL in a browser. After Google redirects to 127.0.0.1, the page may fail to load; copy the complete 127.0.0.1 address from the browser's address bar and paste it in the field.";
					manualInteraction.showAuthorizationUrl(captured.value.url, instructions);
					const promptController = new AbortController();
					let entered: Awaited<ReturnType<typeof raceAuthentication<string>>>;
					try {
						entered = await raceAuthentication(
							manualInteraction.promptForCallback(promptController.signal, captured.value.redirectUrl.href),
							authentication,
						);
					} catch (error) {
						promptController.abort();
						throw error;
					}
					if (entered.authenticated) {
						promptController.abort();
					} else {
						await relay.forwardCallback(entered.value, captured.value, signal);
					}
				}
			}
			await authentication;
			this.assertEpoch(loginEpoch);
			await connection.newSession(cwd, signal);
			this.assertEpoch(loginEpoch);
			const saved = geminiHomeOverride
				? inspectAntigravityAuth(targetAcpDir, {}).status === "oauth-refreshable"
				: hasSavedGoogleLogin(this.configuredDataDir);
			if (!saved) {
				throw new AntigravityAcpError("auth", "Antigravity did not save a Google login for this Pi profile");
			}
		} finally {
			relay?.dispose();
			await connection?.close();
		}
	}

	async verifyApiKey(apiKey: string, options: VerifyApiKeyOptions = {}): Promise<void> {
		if (this.usesNativeCli) throw new AntigravityAcpError("auth", NATIVE_AUTH_GUIDANCE);
		this.assertActive();
		const { signal, onProgress } = options;
		const epoch = this.epoch;
		if (this.ensureAgent) await this.ensureRuntime(onProgress);
		this.assertEpoch(epoch);
		const cwd = utilityCwd(this.configuredDataDir);
		let sessionId: string | undefined;
		let reply = "";
		const connection = this.createConnection({
			cwd,
			promptIdleTimeoutMs: QUOTA_TIMEOUT_MS,
			handlers: {
				onUpdate: ({ sessionId: id, update }) => {
					if (
						id === sessionId &&
						update.sessionUpdate === "agent_message_chunk" &&
						update.content.type === "text"
					) {
						reply += update.content.text;
					}
				},
			},
		});
		try {
			const initialize = await connection.initialize(signal);
			this.assertEpoch(epoch);
			await authenticateForCredential(connection, initialize, apiKey, signal);
			this.assertEpoch(epoch);
			sessionId = (await connection.newSession(cwd, signal)).sessionId;
			this.assertEpoch(epoch);
			// The server accepts any key at authenticate and session/new; only a prompt tells a bad key apart.
			// One tiny request checks the key: a valid one answers, a refused one says so in the reply.
			try {
				await connection.prompt({ sessionId, prompt: [{ type: "text", text: "Reply with OK." }] }, signal);
			} catch (error) {
				const detail = errorMessage(error);
				// A good key out of quota (or a transient failure) is not a refused key: let it through or rethrow as is.
				if (error instanceof AntigravityAcpError && error.code === "quota") {
					// The key authenticated; the account or model is out of quota right now.
				} else if ((error instanceof AntigravityAcpError && error.code === "auth") || apiKeyRefused(detail)) {
					throw new AntigravityAcpError("auth", `Antigravity refused this Gemini API key: ${detail}`);
				} else {
					throw error;
				}
			}
			if (apiKeyRefused(reply)) {
				throw new AntigravityAcpError(
					"auth",
					`Antigravity refused this Gemini API key: ${reply.trim().slice(0, 300)}`,
				);
			}
		} finally {
			await connection.close();
			forgetThrowawaySession(connection, sessionId, this.configuredDataDir);
		}
	}

	inspectLocalAuth(): AntigravityAuthHealth {
		return inspectAntigravityAuth(providerAcpDirectory(this.configuredDataDir));
	}

	clearQuotaCache(): void {
		this.quotaCache = undefined;
	}

	invalidateEpoch(): void {
		this.epoch += 1;
	}

	ensureRuntime(onProgress?: (message: string) => void): Promise<void> {
		return ensureAntigravityAcpReady(onProgress, {
			updateMode: this.updateMode,
			...(this.configuredDataDir ? { dataDir: this.configuredDataDir } : {}),
		});
	}

	runtimeSetupStatus(): RuntimeSetupStatus {
		return inspectRuntimeSetup({ updateMode: this.updateMode });
	}

	checkRuntimeUpdate(force = false): Promise<RuntimeUpdateStatus> {
		return checkAntigravityAcpUpdate(force);
	}

	updateRuntime(
		onProgress?: (message: string) => void,
	): Promise<{ version: string; changed: boolean; binary: string }> {
		return updateAntigravityAcpRuntime(onProgress, {
			...(this.configuredDataDir ? { dataDir: this.configuredDataDir } : {}),
		});
	}

	close(): Promise<void> {
		this.disposed = true;
		this.epoch += 1;
		this.quotaCache = undefined;
		this.closePromise ??= Promise.allSettled(
			[...this.activeConnections].map((connection) => connection.close()),
		).then(() => undefined);
		return this.closePromise;
	}

	// A separate short-lived process, never a user's warm session, so `/usage` cannot race user turns.
	private async fetchQuota(apiKey: string | undefined): Promise<AntigravityQuotaSnapshot> {
		this.assertActive();
		const epoch = this.epoch;
		if (this.ensureAgent) await this.ensureRuntime();
		this.assertEpoch(epoch);
		let sessionId: string | undefined;
		let text = "";
		const cwd = utilityCwd(this.configuredDataDir);
		const connection = this.createConnection(
			{
				cwd,
				promptIdleTimeoutMs: QUOTA_TIMEOUT_MS,
				handlers: {
					onUpdate: ({ sessionId: id, update }) => {
						if (
							id === sessionId &&
							update.sessionUpdate === "agent_message_chunk" &&
							update.content.type === "text"
						) {
							text += update.content.text;
						}
					},
					onPermission: async () => ({ outcome: { outcome: "cancelled" } }),
				},
			},
			apiKey,
		);
		try {
			const initialize = await connection.initialize();
			this.assertEpoch(epoch);
			await authenticateForCredential(connection, initialize, apiKey);
			this.assertEpoch(epoch);
			sessionId = (await connection.newSession(cwd)).sessionId;
			this.assertEpoch(epoch);
			// agy answers a bare "/usage" text block itself: no model turn, no quota spent.
			await connection.prompt({ sessionId, prompt: [{ type: "text", text: "/usage" }] });
			return parseUsageQuota(text);
		} finally {
			await connection.close();
			// agy keeps no index and offers no delete RPC; remove the files only once the process is gone (close() can give up on a process that ignored SIGKILL).
			forgetThrowawaySession(connection, sessionId, this.configuredDataDir);
		}
	}

	private createConnection(
		options: AntigravityConnectionOptions,
		apiKey?: string,
		geminiHomeOverride?: string,
	): AntigravityAcpConnection {
		this.assertActive();
		this.beforeConnect?.();
		const nativeCli = this.nativeCliPath === undefined ? undefined : resolveNativeAgy(this.nativeCliPath);
		const env = nativeCli
			? { ...(options.env ?? process.env) }
			: geminiHomeOverride
				? fileBackedAcpEnvironment(geminiHomeOverride, options.env)
				: providerAcpEnvironment(options.env, this.configuredDataDir);
		if (apiKey && isGoogleLoginMarker(apiKey)) delete env.GEMINI_API_KEY;
		const connection = this.connectionFactory({ ...options, env, ...(nativeCli ? { nativeCli } : {}) });
		this.activeConnections.add(connection);
		this.onConnection?.(connection);
		void connection.process.exited.then(() => this.activeConnections.delete(connection)).catch(() => undefined);
		return connection;
	}

	private assertEpoch(epoch: number): void {
		this.assertActive();
		if (epoch !== this.epoch) {
			throw new AntigravityAcpError("process_exit", "Antigravity session was closed during setup");
		}
	}

	private assertActive(): void {
		if (this.disposed) throw new AntigravityAcpError("process_exit", "Antigravity ACP runtime is closed");
	}
}

export async function authenticateForCredential(
	connection: AntigravityAcpConnection,
	initialize: InitializeResponse,
	apiKey: string | undefined,
	signal?: AbortSignal,
): Promise<void> {
	if (!apiKey || isGoogleLoginMarker(apiKey)) return;
	const method = initialize.authMethods?.find((candidate) => {
		const meta = candidate._meta as Record<string, unknown> | null | undefined;
		return "api-key" in (meta ?? {}) || /api key/iu.test(candidate.name);
	});
	if (!method) throw new AntigravityAcpError("auth", "Antigravity ACP did not advertise API-key authentication");
	await connection.authenticate({ methodId: method.id, _meta: { "api-key": apiKey } }, signal);
}

/** Google's reply when a Gemini API key is not accepted (the server answers with this text, not an error). */
const API_KEY_REFUSAL =
	/(?:api key not valid|api key is invalid|invalid api key|api_key_invalid|api key expired|pass a valid api key|api key was reported as leaked|permission_denied|unauthenticated)/iu;

function apiKeyRefused(text: string): boolean {
	return API_KEY_REFUSAL.test(text);
}

// agy keeps no index and offers no delete RPC, so a throwaway session's files are removed directly,
// but only once its process is gone: close() can give up on a process that ignored SIGKILL.
export function forgetThrowawaySession(
	connection: AntigravityAcpConnection,
	sessionId: string | undefined,
	dataDirOverride?: string,
): void {
	if (sessionId && !connection.process.alive) removeConversation(sessionId, providerAcpDirectory(dataDirOverride));
}

function isolatedUtilityCwd(geminiHomeDir: string): string {
	const dir = path.join(geminiHomeDir, "utility-cwd");
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	return dir;
}

async function raceAuthentication<T>(
	step: Promise<T>,
	authentication: Promise<void>,
): Promise<{ authenticated: true } | { authenticated: false; value: T }> {
	return Promise.race([
		step.then((value) => ({ authenticated: false as const, value })),
		authentication.then(() => ({ authenticated: true as const })),
	]);
}
