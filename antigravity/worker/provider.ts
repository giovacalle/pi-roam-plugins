import {
	type Api,
	type ApiStreamOptions,
	type AssistantMessageEventStream,
	createProvider,
	type Model,
	type Provider,
	type ProviderEnv,
	type SimpleStreamOptions,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";

import type { AcpSessionStore } from "../core/acp/session-store.ts";
import { DEFAULT_MAX_SESSIONS_PER_PROCESS, type PermissionMode } from "../core/constants.ts";
import { API_ID, modelForAcpStream, PROVIDER_ID } from "../core/models.ts";
import { setDataDir } from "../core/paths.ts";
import { type AntigravityConnectionFactory, AntigravityRuntime, type AntigravityRuntimeOptions } from "./runtime.ts";
import type { PiEventWriter } from "./stream/pi-events.ts";

export interface WorkerProviderOptions {
	/** Resolve the session's working directory (e.g. from Pi Roam's session location / worker dir). */
	resolveCwd?: (sessionId: string) => string | undefined;
	/** Optional callback telling the MCP bridge which tools are Pi built-ins (for bash timeout cap). */
	isBuiltinTool?: (name: string) => boolean;
	/** Injectable connection factory (primarily for tests using fake-agent.mjs). */
	connectionFactory?: AntigravityConnectionFactory;
	/** Permission mode for the worker runtime. Defaults to `"yolo"`. */
	permissionMode?: PermissionMode;
	/** Optional explicit session store (or `null` to disable persistence). */
	sessionStore?: AcpSessionStore | null;
	/** Additional runtime options (explicit fields override env defaults). */
	runtimeOptions?: AntigravityRuntimeOptions;
}

export interface WorkerProviderBundle {
	readonly provider: Provider<typeof API_ID>;
	/** Returns the lazily created runtime, or `undefined` if no request has started it yet. */
	getRuntime(): AntigravityRuntime | undefined;
	/** Close one Pi session's warm binding (keeps persisted session record for resume). */
	closeSession(sessionId: string): Promise<void>;
	/** Close the runtime and all active ACP processes. */
	close(): Promise<void>;
}

export function createWorkerProvider(options: WorkerProviderOptions = {}): WorkerProviderBundle {
	let runtime: AntigravityRuntime | undefined;

	const ensureRuntime = (env?: ProviderEnv): AntigravityRuntime => {
		if (runtime) return runtime;
		const sharedProcess =
			options.runtimeOptions?.sharedProcess ?? parseBooleanEnv(env?.PI_ROAM_ANTIGRAVITY_SHARED_PROCESS, true);
		const maxSessionsPerProcess =
			options.runtimeOptions?.maxSessionsPerProcess ??
			parsePositiveIntEnv(env?.PI_ROAM_ANTIGRAVITY_MAX_SESSIONS, DEFAULT_MAX_SESSIONS_PER_PROCESS);
		runtime = new AntigravityRuntime(
			options.connectionFactory,
			options.permissionMode ?? "yolo",
			options.sessionStore,
			{
				...options.runtimeOptions,
				sharedProcess,
				maxSessionsPerProcess,
			},
		);
		return runtime;
	};

	const dispatch = (
		model: Model<Api>,
		context: TranscriptContext,
		requestOptions: ApiStreamOptions<Api> | SimpleStreamOptions | undefined,
	): AssistantMessageEventStream => {
		const simpleOptions = (requestOptions ?? {}) as SimpleStreamOptions;
		const env = simpleOptions.env;
		if (env?.PI_ROAM_ANTIGRAVITY_DATA_DIR) {
			setDataDir(env.PI_ROAM_ANTIGRAVITY_DATA_DIR);
		}
		const activeRuntime = ensureRuntime(env);
		const sessionId = simpleOptions.sessionId;
		if (sessionId) {
			const cwd = options.resolveCwd?.(sessionId);
			if (cwd) activeRuntime.setSessionCwd(sessionId, cwd);
			if (options.isBuiltinTool) activeRuntime.setSessionBuiltinTools(sessionId, options.isBuiltinTool);
		}
		const acpModel = modelForAcpStream(model as Model<typeof API_ID>, [model as Model<typeof API_ID>]);

		// Durable aborts the per-invocation AbortSignal after receiving stopReason: "toolUse"
		// to clean up that invocation, while ACP keeps the prompt parked waiting for the MCP tool
		// result. Forward aborts through a scoped controller only while this slice is still active,
		// and detach once the returned stream settles.
		const callerSignal = simpleOptions.signal;
		const scopedController = callerSignal ? new AbortController() : undefined;
		let settled = false;
		let writer: PiEventWriter | undefined;
		const forwardAbort = () => {
			if (settled || writer?.finished) return;
			scopedController?.abort(callerSignal?.reason);
		};
		if (callerSignal && scopedController) {
			if (callerSignal.aborted) {
				scopedController.abort(callerSignal.reason);
			} else {
				callerSignal.addEventListener("abort", forwardAbort, { once: true });
			}
		}
		const detach = () => {
			settled = true;
			callerSignal?.removeEventListener("abort", forwardAbort);
		};

		const forwardedOptions: SimpleStreamOptions = {
			...simpleOptions,
			...(scopedController ? { signal: scopedController.signal } : {}),
		};
		writer = activeRuntime.stream(acpModel, context, forwardedOptions);
		if (writer.finished) {
			detach();
		} else {
			void writer.stream.result().then(detach, detach);
		}
		return writer.stream;
	};

	const provider = createProvider<typeof API_ID>({
		id: PROVIDER_ID,
		name: "Antigravity",
		auth: {
			apiKey: {
				name: "Antigravity",
				async resolve() {
					return { auth: {} };
				},
			},
		},
		models: [],
		api: {
			[API_ID]: {
				stream: dispatch,
				streamSimple: dispatch,
			},
		},
	});

	return {
		provider,
		getRuntime: () => runtime,
		closeSession: async (sessionId: string) => {
			await runtime?.closeSession(sessionId);
		},
		close: async () => {
			const current = runtime;
			runtime = undefined;
			await current?.close();
		},
	};
}

function parseBooleanEnv(value: string | undefined, fallback: boolean): boolean {
	if (value === undefined) return fallback;
	const normalized = value.trim().toLowerCase();
	if (normalized === "true" || normalized === "1" || normalized === "yes") return true;
	if (normalized === "false" || normalized === "0" || normalized === "no") return false;
	return fallback;
}

function parsePositiveIntEnv(value: string | undefined, fallback: number): number {
	if (value === undefined || value.trim() === "") return fallback;
	const parsed = Number(value);
	return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : fallback;
}
