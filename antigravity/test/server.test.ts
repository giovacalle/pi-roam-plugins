// The Antigravity kind on the server, with the real sign-in plugin beside it and a fake agy behind it: the contract every
// model provider keeps, who may make one, both sign-ins, a request's auth, the models, the quota and the settings.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { after, afterEach, beforeEach, describe, it, mock } from "node:test";
import { setTimeout } from "node:timers/promises";
import {
	BACKGROUND_CONTEXT as context,
	contribute,
	defineFacet,
	type IdOf,
	type JsonValue,
	type PiRoamPrincipal,
	PluginError,
	type PluginFacet,
	type TableItem,
	until,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf, type Prompt } from "@earendil-works/pi-roam/v1/auth";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { type ShellVariableFollower, ShellVariableFollowers } from "@earendil-works/pi-roam/v1/server/shell-env";
import {
	builtInPlugin,
	ids,
	type KindServer,
	kindServer,
	modelProviderCases,
	owner,
	pluginFacet,
	refused,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { ProviderKind } from "../contract.ts";
import { platformKey } from "../core/acp/setup.ts";
import { isGoogleLoginMarker, newGoogleLoginMarker } from "../core/auth.ts";
import { antigravityPlugin } from "../plugin.ts";
import { type Sandbox, sandbox } from "./helpers.ts";
import { installedPlugin } from "./installed.ts";

type Person = Extract<PiRoamPrincipal, { kind: "person" }>;
type Server = KindServer<typeof ProviderKind>;

const FLOW = flowOf(ProviderKind);
const REGISTRY = "https://raw.githubusercontent.com/agentclientprotocol/registry/main/antigravity-acp/agent.json";
const API_KEY = { type: "api_key", key: "test-key" };
const SESSION = ids.session("s1");
const AGENT = { kind: "worker", session: SESSION } as const;

/** The vault in memory: the real one keeps its key in the machine's data folder or its keychain. */
function memorySecrets(values: Map<string, Uint8Array>): PluginFacet<PiRoamPrincipal> {
	const at = (thing: string, token: string) => `${thing}/${token}`;
	const unused = async (): Promise<never> => {
		throw new Error("memorySecrets: not served");
	};
	return {
		name: "pi.secrets",
		facet: defineFacet((host) => {
			host.serve(Secrets, () => ({
				put: async ({ thing, value }) => {
					const token = randomUUID();
					values.set(at(thing, token), Uint8Array.from(value));
					return token;
				},
				get: async ({ thing, token }) => {
					const value = values.get(at(thing, token));
					if (value === undefined) throw new PluginError("pi.secrets.item-missing", "no such secret");
					return Uint8Array.from(value);
				},
				replace: async ({ thing, token, value }) => {
					values.set(at(thing, token), Uint8Array.from(value));
					return null;
				},
				remove: async ({ thing, token }) => {
					values.delete(at(thing, token));
					return null;
				},
				keepOnly: async ({ thing, tokens = [] }) => {
					const kept = new Set(tokens.map((token) => at(thing, token)));
					for (const key of values.keys()) if (key.startsWith(`${thing}/`) && !kept.has(key)) values.delete(key);
					return null;
				},
				seal: unused,
				unseal: unused,
				stageRecoveryKey: unused,
				unstageRecoveryKey: unused,
			}));
		}),
	};
}

/** Captures the plugin's ShellVariableFollower so tests can drive followed env changes without touching the host shell. */
function memoryShellEnv(captured: { follower?: ShellVariableFollower }): PluginFacet<PiRoamPrincipal> {
	return {
		name: "pi.shell-env",
		facet: defineFacet((host) => {
			host.serve(ShellVariableFollowers, {
				compose: (table) => {
					const out = new Map<string, TableItem<ShellVariableFollower>>();
					for (const item of table) {
						for (const one of item.value) {
							captured.follower = one;
							out.set(one.follower, { ...item, value: one });
						}
					}
					return out;
				},
			});
			contribute(host, "pi.shell-env.capture", (part) => {
				const followers = part.registry(ShellVariableFollowers);
				part.on(followers, ({ value }) => {
					for (const item of value.values()) captured.follower = item.value;
				});
			});
		}),
	};
}

const installed = installedPlugin();
after(() => installed.dispose());

let box: Sandbox;
let secrets: Map<string, Uint8Array>;
let shellEnv: { follower?: ShellVariableFollower };
let k: Server | undefined;
/** The release the official ACP registry lists; undefined: the registry is unreachable. */
let officialVersion: string | undefined;
/** How many times the official ACP registry was asked. */
let registryRequests: number;
/** What the official ACP registry waits for before it answers; undefined: nothing. */
let registryHeld: PromiseWithResolvers<void> | undefined;
/** How many times a runtime archive was requested from Google's download host. */
let googleDownloads: number;

beforeEach(() => {
	box = sandbox();
	box.env("PI_ROAM_ANTIGRAVITY_DATA_DIR", box.dataDir);
	secrets = new Map();
	shellEnv = {};
	officialVersion = undefined;
	registryRequests = 0;
	registryHeld = undefined;
	googleDownloads = 0;
	// Only the sign-in's callback to this machine may leave the process: an update check must not reach Google.
	const realFetch = globalThis.fetch;
	mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
		const url = new URL(input instanceof Request ? input.url : input);
		if (url.href === REGISTRY) {
			registryRequests++;
			await registryHeld?.promise;
			if (officialVersion === undefined) throw new Error("registry unreachable");
			return Response.json({
				version: officialVersion,
				distribution: { binary: { [platformKey()]: { archive: "https://dl.google.com/unused.zip" } } },
			});
		}
		if (url.hostname === "dl.google.com") {
			googleDownloads++;
			return new Response("not the approved archive");
		}
		if (url.hostname !== "127.0.0.1") throw new Error(`the test has no network: ${url.origin}`);
		return realFetch(input, init);
	});
});

afterEach(async () => {
	registryHeld?.resolve();
	await k?.close();
	k = undefined;
	mock.restoreAll();
	box.dispose();
});

async function start(): Promise<Server> {
	// Its own modules: what `sandbox` sets in this process's `core/` does not reach the built facet, the environment does.
	const built = await pluginFacet(installed.dir, "server", context);
	k = await kindServer(
		{ name: antigravityPlugin.name, root: installed.dir, server: built.facet },
		ProviderKind,
		context,
		[memorySecrets(secrets), memoryShellEnv(shellEnv), await pluginFacet(builtInPlugin("auth"), "server", context)],
	);
	return k;
}

function held(server: Server, person: Person, credential: JsonValue = API_KEY): Promise<AttemptId> {
	return server.host.root(
		async (ctx) =>
			(await ctx.get(CredentialSignIns, { person: person.person })).hold({ flow: FLOW, credential }, ctx),
		context,
	);
}

/** Makes a provider in Pi as `person` does on its page. */
function make(server: Server, person: Person, attempt?: AttemptId): Promise<IdOf<typeof ProviderKind>> {
	return server.host.root(
		async (ctx) => {
			const pi = await ctx.get(Workspace, { workspace: server.pi });
			await until(pi.state, () => pi.makeThing !== undefined, within("Make in Pi", ctx));
			const input = attempt === undefined ? {} : { attempt };
			const made = await pi.makeThing!({ kind: ProviderKind.name, name: "Antigravity", input }, ctx);
			return made.thing as IdOf<typeof ProviderKind>;
		},
		context,
		{ principal: person },
	);
}

async function signedIn(credential: JsonValue = API_KEY) {
	const server = await start();
	const maker = await owner(server, context);
	const provider = await make(server, maker, await held(server, maker, credential));
	return { server, maker, provider };
}

/** What a session's agent gets for one request. */
async function authorized(server: Server, provider: IdOf<typeof ProviderKind>) {
	const workspace = await server.workspace(SESSION);
	return server.holding(AGENT, workspace, provider, (ref, ctx) => ref.authorize!({}, ctx));
}

/** Runs a real sign-in of `person`, answering its one question with `answer`; how it ended. */
function signIn(server: Server, person: Person, method: string, answer: (prompt: Prompt, told: string) => string) {
	return server.host.root(async (ctx) => {
		const signIns = await ctx.get(CredentialSignIns, { person: person.person });
		const attempt = await signIns.start({ flow: FLOW, method }, ctx);
		const asked = await until(
			signIns.attempt,
			(now) => now !== null && (now.status !== "working" || now.prompt !== null),
			within("the sign-in's question", ctx),
		);
		assert.ok(asked?.status === "working" && asked.prompt, `it asks: ${JSON.stringify(asked)}`);
		const value = answer(asked.prompt, JSON.stringify(asked.notices));
		await signIns.answer({ prompt: asked.prompt.prompt, value }, ctx);
		const ended = await until(
			signIns.attempt,
			(now) => now !== null && now.status !== "working",
			within("the sign-in's end", ctx),
		);
		return { attempt, ended };
	}, context);
}

modelProviderCases("Antigravity", async () => {
	const { server, maker, provider } = await signedIn();
	const workspace = await server.workspace(SESSION);
	const reader = await server.person("Reader", workspace);
	await server.role(workspace, workspace, { kind: "person", person: reader.person }, "viewer");
	const outsider = await server.host.root(
		async (ctx) => ({
			kind: "person" as const,
			person: await server.things.createPerson({ name: "Outsider", madeBy: { kind: "manual" } }, ctx),
			name: "Outsider",
		}),
		context,
	);
	return { host: server.host, Kind: ProviderKind, workspace, provider, maker, reader, outsider, agent: AGENT };
});

describe("the build", () => {
	it("builds the worker facet as a Pi does, with the installed dependencies only", async () => {
		assert.equal(typeof (await pluginFacet(installed.dir, "worker", context)).facet.setup, "function");
	});
});

describe("making one", () => {
	it("refuses an Editor who is not the owner, and keeps nothing", async () => {
		const server = await start();
		const ann = await server.person("Ann");
		await refused(make(server, ann, await held(server, ann)), "forbidden", "ownersOnly");
		assert.equal(secrets.size, 0);
	});

	it("refuses the owner without a finished sign-in", async () => {
		const server = await start();
		await assert.rejects(make(server, await owner(server, context)), /sign-in attempt is required/u);
	});

	it("refuses a credential of another shape, and keeps nothing", async () => {
		const server = await start();
		const maker = await owner(server, context);
		await assert.rejects(make(server, maker, await held(server, maker, { type: "api_key", key: " " })));
		assert.equal(secrets.size, 0);
	});

	it("removes the credential with the provider", async () => {
		const { server, provider } = await signedIn();
		assert.equal(secrets.size, 1);
		await server.things.remove({ workspace: server.pi, thing: provider }, context);
		// Pi Roam runs the kind's `deleted` as a job of its own, after the removal's commit.
		for (let left = 500; secrets.size > 0 && left > 0; left--) await setTimeout(10);
		assert.equal(secrets.size, 0);
	});
});

describe("a request's auth", () => {
	it("carries the API key, the data folder and the settings", async () => {
		const { server, provider } = await signedIn();
		const answer = await authorized(server, provider);
		assert.deepEqual(answer.auth, { apiKey: "test-key" });
		assert.deepEqual(answer.env, {
			PI_ROAM_ANTIGRAVITY_DATA_DIR: box.dataDir,
			PI_ROAM_ANTIGRAVITY_SHARED_PROCESS: "1",
			PI_ROAM_ANTIGRAVITY_MAX_SESSIONS: "4",
		});
		assert.equal(answer.source, "Gemini API key");
	});

	it("is refused for a Google login whose token file is gone, and says to sign in again", async () => {
		const { server, maker, provider } = await signedIn({ type: "oauth", marker: newGoogleLoginMarker() });
		await assert.rejects(authorized(server, provider), /sign in again/u);
		await server.holding(maker, server.pi, provider, async (ref) =>
			assert.equal(ref.info!.value.status, "signInAgain"),
		);
	});

	it("uses the new credential after signing in again, and drops the old one", async () => {
		const { server, maker, provider } = await signedIn();
		const attempt = await held(server, maker, { type: "api_key", key: "second-key" });
		await server.holding(maker, server.pi, provider, (ref, ctx) => ref.signInAgain!({ attempt }, ctx));
		assert.deepEqual((await authorized(server, provider)).auth, { apiKey: "second-key" });
		assert.equal(secrets.size, 1);
	});
	it("keeps a followed GEMINI_API_KEY in memory only, never in the persisted store, and clears it on notFollowed", async () => {
		const { server, maker, provider } = await signedIn();
		secrets.clear();
		await assert.rejects(authorized(server, provider), /sign in again/u);

		const secretKey = "shell-secret-key-never-persisted-9911";
		await server.holding(maker, server.pi, provider, async (ref, ctx) => {
			assert.ok(shellEnv.follower, "catalog registers ShellVariableFollowers");
			await server.host.root((rootCtx) => shellEnv.follower!.changed("GEMINI_API_KEY", secretKey, rootCtx), context);
			// Force a Found write/checkpoint while the followed env key is active in memory.
			await ref.checkRuntime!({}, ctx);
		});

		const answer = await authorized(server, provider);
		assert.deepEqual(answer.auth, { apiKey: secretKey });
		assert.equal(answer.source, "GEMINI_API_KEY");

		// Inspect the persisted Chord store files (main DB + WAL/SHM if present): the secret must never be written to disk.
		for (const suffix of ["", "-wal", "-shm"]) {
			const file = `${server.world.path}${suffix}`;
			if (!fs.existsSync(file)) continue;
			const content = fs.readFileSync(file).toString("latin1");
			assert.equal(content.includes(secretKey), false, `persisted store ${file} must not contain GEMINI_API_KEY`);
		}

		await server.host.root((rootCtx) => shellEnv.follower!.notFollowed(["GEMINI_API_KEY"], rootCtx), context);
		await assert.rejects(authorized(server, provider), /sign in again/u);
	});
});

describe("signing in", () => {
	it("asks for a Gemini API key, checks it with agy, and hands it over", async () => {
		const server = await start();
		const maker = await owner(server, context);
		const { attempt, ended } = await signIn(server, maker, "api_key", (prompt) => {
			assert.equal(prompt.type, "secret");
			return "  typed-key  ";
		});
		assert.equal(ended?.status, "done", JSON.stringify(ended));
		assert.ok(
			box.log().some(({ method }) => method === "authenticate"),
			"agy checked the key",
		);
		assert.ok(
			box
				.log()
				.filter(({ method }) => method === "session/prompt")
				.some((entry) => JSON.stringify(entry.prompt ?? "").includes("Reply with OK.")),
			"a tiny request tells a good key from a refused one",
		);
		const provider = await make(server, maker, attempt);
		assert.deepEqual((await authorized(server, provider)).auth, { apiKey: "typed-key" });
	});

	it("refuses a Gemini API key the server does not accept", async () => {
		box.useScenario("invalid-api-key");
		const server = await start();
		const maker = await owner(server, context);
		const { ended } = await signIn(server, maker, "api_key", () => "banana");
		assert.equal(ended?.status, "ended");
		assert.match(JSON.stringify(ended?.failure), /refused this Gemini API key/u);
	});

	it("keeps a probe failure that is not a refused key as it is", async () => {
		box.useScenario("probe-error");
		const server = await start();
		const maker = await owner(server, context);
		const { ended } = await signIn(server, maker, "api_key", () => "good-key");
		assert.equal(ended?.status, "ended");
		const failure = JSON.stringify(ended?.failure);
		assert.match(failure, /boom/u);
		assert.doesNotMatch(failure, /refused this Gemini API key/u);
	});

	it("accepts a Gemini API key whose probe is only out of quota", async () => {
		box.useScenario("resource-exhausted");
		const server = await start();
		const maker = await owner(server, context);
		const { attempt, ended } = await signIn(server, maker, "api_key", () => "good-key");
		assert.equal(ended?.status, "done", JSON.stringify(ended));
		const provider = await make(server, maker, attempt);
		assert.deepEqual((await authorized(server, provider)).auth, { apiKey: "good-key" });
	});

	it("shows Google's link, writes the token only when adopted by the owner, and stores only the marker in Secrets", async () => {
		box.useScenario("headless-auth");
		const server = await start();
		const maker = await owner(server, context);
		const { attempt, ended } = await signIn(server, maker, "oauth", (prompt, told) => {
			assert.equal(prompt.type, "manual_code");
			assert.ok(
				(JSON.parse(told) as Array<{ type: string }>).some((notice) => notice.type === "auth_url"),
				"the link is an auth_url notice, so the form offers the paste field",
			);
			const link = new URL(/https:\/\/accounts\.google\.com[^"]+/u.exec(told)![0]);
			assert.equal(
				prompt.returnTo,
				link.searchParams.get("redirect_uri"),
				"the paste field is bound to the return address",
			);
			const callback = new URL(link.searchParams.get("redirect_uri")!);
			callback.searchParams.set("state", link.searchParams.get("state")!);
			callback.searchParams.set("code", "pasted-code");
			return callback.toString();
		});
		assert.equal(ended?.status, "done", JSON.stringify(ended));
		const token = path.join(box.dataDir, "gemini", "antigravity-acp", "acp_token.json");
		assert.equal(fs.existsSync(token), false, "live token file is not written before owner adoption");

		const provider = await make(server, maker, attempt);
		assert.deepEqual(JSON.parse(fs.readFileSync(token, "utf8")), { refresh_token: "pasted-code" });
		assert.equal(fs.statSync(token).mode & 0o777, 0o600);

		assert.equal(secrets.size, 1);
		const storedSecretText = Buffer.from([...secrets.values()][0]!).toString("utf8");
		const storedSecret = JSON.parse(storedSecretText) as Record<string, unknown>;
		assert.equal(storedSecret.type, "oauth");
		assert.ok(typeof storedSecret.marker === "string" && isGoogleLoginMarker(storedSecret.marker));
		assert.equal("token" in storedSecret, false, "token must never be stored in Secrets");
		assert.equal(storedSecretText.includes("pasted-code"), false, "refresh token must never appear in Secrets");

		const answer = await authorized(server, provider);
		assert.ok(isGoogleLoginMarker(answer.auth.apiKey!), "a request carries a marker, never the token");
		assert.equal(answer.source, "Google OAuth");

		// Removing the last OAuth provider deletes the saved token file too.
		await server.things.remove({ workspace: server.pi, thing: provider }, context);
		for (let left = 500; fs.existsSync(token) && left > 0; left--) await setTimeout(10);
		assert.equal(fs.existsSync(token), false, "removing the last OAuth provider deletes acp_token.json");
	});

	it("leaves an existing live OAuth token untouched when a new OAuth sign-in is cancelled", async () => {
		box.useScenario("headless-auth");
		const token = path.join(box.dataDir, "gemini", "antigravity-acp", "acp_token.json");
		fs.mkdirSync(path.dirname(token), { recursive: true, mode: 0o700 });
		fs.writeFileSync(token, JSON.stringify({ refresh_token: "existing-live-token" }), { mode: 0o600 });

		const { server, maker, provider } = await signedIn({ type: "oauth", marker: newGoogleLoginMarker() });
		assert.equal((await authorized(server, provider)).source, "Google OAuth");

		await server.host.root(async (ctx) => {
			const signIns = await ctx.get(CredentialSignIns, { person: maker.person });
			const attempt = await signIns.start({ flow: FLOW, method: "oauth" }, ctx);
			const asked = await until(
				signIns.attempt,
				(now) => now !== null && (now.status !== "working" || now.prompt !== null),
				within("the sign-in's question", ctx),
			);
			assert.ok(asked?.status === "working" && asked.prompt?.type === "manual_code");
			await signIns.cancel({ attempt }, ctx);
			await until(
				signIns.attempt,
				(now) => now === null || now.status !== "working",
				within("cancelled sign-in", ctx),
			);
		}, context);

		assert.deepEqual(JSON.parse(fs.readFileSync(token, "utf8")), { refresh_token: "existing-live-token" });
		assert.equal((await authorized(server, provider)).source, "Google OAuth");
	});

	it("prevents a non-owner OAuth sign-in from wiping or replacing the owner's live token", async () => {
		box.useScenario("headless-auth");
		const token = path.join(box.dataDir, "gemini", "antigravity-acp", "acp_token.json");
		fs.mkdirSync(path.dirname(token), { recursive: true, mode: 0o700 });
		fs.writeFileSync(token, JSON.stringify({ refresh_token: "owner-live-token" }), { mode: 0o600 });

		const { server, provider } = await signedIn({ type: "oauth", marker: newGoogleLoginMarker() });
		const mallory = await server.person("Mallory");
		await server.role(server.pi, provider, { kind: "person", person: mallory.person }, "admin");

		const { attempt, ended } = await signIn(server, mallory, "oauth", (_prompt, told) => {
			const link = new URL(/https:\/\/accounts\.google\.com[^"]+/u.exec(told)![0]);
			const callback = new URL(link.searchParams.get("redirect_uri")!);
			callback.searchParams.set("state", link.searchParams.get("state")!);
			callback.searchParams.set("code", "mallory-code");
			return callback.toString();
		});
		assert.equal(ended?.status, "done", JSON.stringify(ended));
		assert.deepEqual(JSON.parse(fs.readFileSync(token, "utf8")), { refresh_token: "owner-live-token" });

		await refused(make(server, mallory, attempt), "forbidden", "ownersOnly");
		await server.holding(mallory, server.pi, provider, async (ref, ctx) => {
			await refused(ref.signInAgain!({ attempt }, ctx), "forbidden", "ownersOnly");
		});
		assert.deepEqual(JSON.parse(fs.readFileSync(token, "utf8")), { refresh_token: "owner-live-token" });
	});

	it("fails on a callback of another login", async () => {
		box.useScenario("headless-auth");
		const server = await start();
		const maker = await owner(server, context);
		const { ended } = await signIn(server, maker, "oauth", (_prompt, told) => {
			const link = new URL(/https:\/\/accounts\.google\.com[^"]+/u.exec(told)![0]);
			return `${link.searchParams.get("redirect_uri")}?state=other&code=x`;
		});
		assert.equal(ended?.status, "ended");
		assert.equal(fs.existsSync(path.join(box.dataDir, "gemini", "antigravity-acp", "acp_token.json")), false);
	});
});

describe("models, runtime, quota and settings", () => {
	it("refuses to refresh models while signed out, rejecting cleanly", async () => {
		const server = await start();
		const maker = await owner(server, context);
		const attempt = await held(server, maker, { type: "oauth", marker: newGoogleLoginMarker() });
		const provider = await make(server, maker, attempt);
		await server.holding(maker, server.pi, provider, async (ref, ctx) => {
			await assert.rejects(ref.refreshModels!({}, ctx), /sign in before refreshing models/u);
		});
	});

	it("lists the models agy offers after a refresh", async () => {
		const { server, maker, provider } = await signedIn();
		await server.holding(maker, server.pi, provider, async (ref, ctx) => {
			await ref.refreshModels!({}, ctx);
			const list = await until(
				ref.models!,
				({ rows }) => rows.some(({ model }) => model === "gemini-test"),
				within("agy's models", ctx),
			);
			assert.deepEqual(list.rows.map(({ model }) => model).sort(), ["auto", "gemini-test"]);
			await until(ref.modelsRefreshedAt!, ({ kind }) => kind === "refreshed", within("the time", ctx));
		});
	});

	it("finds the runtime ready, also when the update check has no network, without redoing fresh model discovery", async () => {
		const { server, maker, provider } = await signedIn();
		await server.holding(maker, server.pi, provider, async (ref, ctx) => {
			await ref.refreshModels!({}, ctx);
			const sessionsBefore = box.log().filter(({ method }) => method === "session/new").length;
			assert.equal((await ref.checkRuntime!({}, ctx)).state, "ready");
			await until(ref.runtime!, ({ state }) => state === "ready", within("the runtime", ctx));
			const sessionsAfter = box.log().filter(({ method }) => method === "session/new").length;
			assert.equal(sessionsAfter, sessionsBefore, "checkRuntime must not force discovery when models are fresh");
		});
		assert.equal(fs.existsSync(path.join(box.dir, "runtime-root", "current")), false, "nothing was installed");
	});

	it("tells of an official release the bundled list does not have yet, until a check no longer finds one", async () => {
		const { server, maker, provider } = await signedIn();
		await server.holding(maker, server.pi, provider, async (ref, ctx) => {
			officialVersion = "999.0.0";
			assert.equal((await ref.checkRuntime!({}, ctx)).state, "ready");
			const pending = await until(
				ref.runtime!,
				({ detail }) => /999\.0\.0 is out, not in this plugin's bundled list yet/u.test(detail),
				within("the pending line", ctx),
			);
			assert.equal(pending.updateAvailable, false);
			officialVersion = "1.0.0";
			await ref.checkRuntime!({}, ctx);
			await until(ref.runtime!, ({ detail }) => detail === "", within("the line cleared", ctx));
		});
	});

	it("asks the official registry only on Check runtime, and keeps its answer in every other check", async () => {
		const { server, maker, provider } = await signedIn();
		await server.holding(maker, server.pi, provider, async (ref, ctx) => {
			officialVersion = "999.0.0";
			await ref.refreshModels!({}, ctx);
			assert.equal(ref.runtime!.value.detail, "");
			assert.equal(registryRequests, 0, "neither the first check nor a model refresh asks the registry");

			await ref.checkRuntime!({}, ctx);
			const checked = await until(
				ref.runtime!,
				({ detail }) => /999\.0\.0 is out/u.test(detail),
				within("the pending line", ctx),
			);
			assert.equal(registryRequests, 1);

			officialVersion = undefined;
			/** The state a check leaves, once it is not the one `before` it. */
			const after = (before: number) =>
				until(ref.runtime!, ({ checkedAt }) => checkedAt > before, within("the check's result", ctx));
			await setTimeout(5);
			await ref.refreshModels!({}, ctx);
			const refreshed = await after(checked.checkedAt);
			assert.equal(refreshed.detail, checked.detail);
			await setTimeout(5);
			await server.host.root(
				(rootCtx) => shellEnv.follower!.changed("GEMINI_API_KEY", "other-key", rootCtx),
				context,
			);
			assert.equal((await after(refreshed.checkedAt)).detail, checked.detail);
			assert.equal(registryRequests, 1, "a refresh and a shell variable change use the saved answer");
		});
	});

	it("holds up nothing else while the official registry does not answer", async () => {
		const { server, maker, provider } = await signedIn();
		await server.holding(maker, server.pi, provider, async (ref, ctx) => {
			await ref.refreshModels!({}, ctx);
			officialVersion = "999.0.0";
			registryHeld = Promise.withResolvers();
			const soon = async <T>(what: string, work: Promise<T>): Promise<T> => {
				const timer = new AbortController();
				const late = setTimeout(5_000, undefined, { signal: timer.signal }).then(() => {
					throw new Error(`${what} waited for the registry`);
				});
				try {
					return await Promise.race([work, late]);
				} finally {
					timer.abort();
					late.catch(() => undefined);
				}
			};
			const checked = await soon("Check runtime", ref.checkRuntime!({}, ctx));
			assert.equal(checked.state, "ready");
			for (let left = 500; registryRequests === 0 && left > 0; left--) await setTimeout(10);
			assert.equal(registryRequests, 1, "Check runtime asks the registry in the background");

			await soon("Refresh models", ref.refreshModels!({}, ctx));
			await soon(
				"a shell variable change",
				server.host.root((rootCtx) => shellEnv.follower!.changed("GEMINI_API_KEY", "other-key", rootCtx), context),
			);
			const updated = await soon("Update runtime", ref.updateRuntime!({}, ctx));
			assert.equal(updated.state, "failed");
			assert.match(updated.detail, /externally managed/u);
			assert.doesNotMatch(
				ref.runtime!.value.detail,
				/999\.0\.0 is out/u,
				"the pending line waits for the registry's answer",
			);

			registryHeld.resolve();
			await until(ref.runtime!, ({ detail }) => /999\.0\.0 is out/u.test(detail), within("the pending line", ctx));
			assert.equal(registryRequests, 1);
		});
	});

	it("starts a repair install while the official registry does not answer, and downloads once", async () => {
		const { server, maker, provider } = await signedIn();
		await server.holding(maker, server.pi, provider, async (ref, ctx) => {
			// No runtime installed anywhere: a check tries to install the bundled release.
			box.env("AGY_ACP_BIN", undefined);
			box.env("HOME", box.dir);
			box.env("USERPROFILE", box.dir);
			box.env("PATH", "");
			officialVersion = "999.0.0";
			registryHeld = Promise.withResolvers();
			const checked = await ref.checkRuntime!({}, ctx);
			assert.equal(checked.state, "failed");
			assert.equal(googleDownloads, 1, "the repair download started while the registry was still answering");
			assert.equal(registryRequests, 1);
			registryHeld.resolve();
			await setTimeout(100);
			assert.equal(googleDownloads, 1, "the registry's late answer starts no second download");
		});
	});

	it("reads the quota from agy's /usage", async () => {
		const { server, maker, provider } = await signedIn();
		await server.holding(maker, server.pi, provider, async (ref, ctx) => {
			const quota = await ref.refreshQuota!({}, ctx);
			assert.equal(quota.state, "ready", quota.error);
			assert.deepEqual(
				quota.snapshot!.groups.map(({ displayName, buckets }) => [
					displayName,
					buckets.map(({ remainingFraction }) => remainingFraction),
				]),
				[
					["Gemini Models", [0.75, 0.9]],
					["Claude and GPT models", [0.6, 1]],
					["Gemini 4 Argon", [0.4]],
				],
			);
		});
	});

	it("says so when agy cannot read the quota", async () => {
		const { server, maker, provider } = await signedIn();
		box.useScenario("usage-unavailable");
		await server.holding(maker, server.pi, provider, async (ref, ctx) => {
			const quota = await ref.refreshQuota!({ force: true }, ctx);
			assert.equal(quota.state, "error");
			assert.notEqual(quota.error, "");
		});
	});

	it("applies the settings to the models and to the next request", async () => {
		const { server, maker, provider } = await signedIn();
		await server.holding(maker, server.pi, provider, async (ref, ctx) => {
			const changed = await ref.updateSettings!({ contextWindow: 300_000, sharedProcess: false }, ctx);
			assert.equal(changed.contextWindow, 300_000);
			assert.equal(changed.permissions, "yolo");
			await until(
				ref.models!,
				({ rows }) => rows.length > 0 && rows.every((row) => row.contextWindow === 300_000),
				within("the context window", ctx),
			);
		});
		assert.equal((await authorized(server, provider)).env?.PI_ROAM_ANTIGRAVITY_SHARED_PROCESS, "0");
	});

	it("gives a Viewer the state, and none of the actions", async () => {
		const { server, provider } = await signedIn();
		const reader = await server.person("Reader");
		await server.role(server.pi, server.pi, { kind: "person", person: reader.person }, "viewer");
		await server.holding(reader, server.pi, provider, async (ref) => {
			assert.notEqual(ref.quota, undefined);
			for (const action of [
				"refreshQuota",
				"updateRuntime",
				"checkRuntime",
				"updateSettings",
				"authorize",
			] as const) {
				assert.equal(ref[action], undefined, action);
			}
		});
	});

	it("refuses a non-owner Editor (and even a non-owner Admin) on all owner-only configuration and runtime actions", async () => {
		const { server, provider } = await signedIn();
		const editor = await server.person("Editor");
		await server.holding(editor, server.pi, provider, async (ref, ctx) => {
			await refused(ref.updateSettings!({ sharedProcess: false }, ctx), "forbidden", "ownersOnly");
			await refused(ref.updateRuntime!({}, ctx), "forbidden", "ownersOnly");
			await refused(ref.checkRuntime!({}, ctx), "forbidden", "ownersOnly");
			await refused(ref.refreshQuota!({ force: true }, ctx), "forbidden", "ownersOnly");
		});

		const admin = await server.person("NonOwnerAdmin");
		await server.role(server.pi, provider, { kind: "person", person: admin.person }, "admin");
		await server.holding(admin, server.pi, provider, async (ref, ctx) => {
			await refused(ref.updateSettings!({ contextWindow: 300_000 }, ctx), "forbidden", "ownersOnly");
			await refused(ref.updateRuntime!({}, ctx), "forbidden", "ownersOnly");
			await refused(ref.checkRuntime!({}, ctx), "forbidden", "ownersOnly");
			await refused(ref.refreshQuota!({}, ctx), "forbidden", "ownersOnly");
			await refused(ref.refreshModels!({}, ctx), "forbidden", "ownersOnly");
			await refused(ref.setPromptCache!({ retention: "short" }, ctx), "forbidden", "ownersOnly");
		});
	});
});
