import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import {
	latestManifestRelease,
	parseRuntimeManifest,
	type RuntimeManifest,
	type RuntimeRelease,
	readBundledRuntimeManifest,
	setBundledRuntimeManifestPath,
} from "../core/acp/runtime-manifest.ts";
import {
	checkAntigravityAcpUpdate,
	ensureAntigravityAcpReady,
	inspectRuntimeSetup,
	platformKey,
	updateAntigravityAcpRuntime,
} from "../core/acp/setup.ts";
import { ROOT, type Sandbox, sandbox, until } from "./helpers.ts";

const REGISTRY = "https://raw.githubusercontent.com/agentclientprotocol/registry/main/antigravity-acp/agent.json";
const UNAPPROVED = "999.0.0";
const PAYLOAD = "not the approved archive";

const archiveUrl = (version: string) =>
	`https://dl.google.com/agy-extensions/releases/test/agy-acp-server-${version}-test.zip`;

function release(version: string, changes: Record<string, unknown> = {}): RuntimeRelease {
	const key = platformKey();
	const suffix = key.startsWith("windows-") ? ".exe" : "";
	return {
		version,
		platforms: {
			[key]: {
				archive: archiveUrl(version),
				archiveSha256: "a".repeat(64),
				archiveBytes: PAYLOAD.length,
				binaryName: suffix ? "agy_acp_server.exe" : "agy_acp_server.par",
				binaryBytes: 1,
				harnessName: suffix ? "localharness_external.exe" : "localharness_external",
				harnessBytes: 1,
				args: [],
				...changes,
			},
		},
	};
}

function manifest(...releases: RuntimeRelease[]): RuntimeManifest {
	return { schemaVersion: 1, generatedAt: "2026-01-01T00:00:00.000Z", releases };
}

describe("runtime manifest", () => {
	afterEach(() => setBundledRuntimeManifestPath(undefined));

	it("reads the committed list, which has no signature", () => {
		setBundledRuntimeManifestPath(path.join(ROOT, "runtime-manifest.json"));
		const bundled = readBundledRuntimeManifest();
		assert.ok(bundled.releases.length > 0);
		assert.equal("signature" in bundled, false);
	});

	it("accepts a valid envelope without a signature, and ignores one", () => {
		const valid = manifest(release("1.0.0"));
		assert.deepEqual(parseRuntimeManifest(JSON.stringify(valid)), valid);
		assert.equal(
			parseRuntimeManifest(JSON.stringify({ ...valid, signature: "ignored" })).releases[0]?.version,
			"1.0.0",
		);
	});

	const rejected: Array<[string, unknown, RegExp]> = [
		["another schema version", { ...manifest(release("1.0.0")), schemaVersion: 2 }, /invalid envelope/u],
		["a missing date", { ...manifest(release("1.0.0")), generatedAt: undefined }, /invalid envelope/u],
		["no releases", manifest(), /invalid envelope/u],
		[
			"more than 32 releases",
			manifest(...Array.from({ length: 33 }, (_, i) => release(`1.0.${i}`))),
			/invalid envelope/u,
		],
		["a duplicate version", manifest(release("1.0.0"), release("1.0.0")), /duplicate version/u],
		[
			"an archive outside Google",
			manifest(release("1.0.0", { archive: "https://example.com/agy-acp-server-1.0.0-test.zip" })),
			/not a trusted Google release URL/u,
		],
		["a bad SHA-256", manifest(release("1.0.0", { archiveSha256: "abc" })), /hash is invalid/u],
		["a bad size", manifest(release("1.0.0", { archiveBytes: 0 })), /size is invalid/u],
	];
	for (const [what, value, message] of rejected) {
		it(`rejects ${what}`, () => {
			assert.throws(() => parseRuntimeManifest(JSON.stringify(value)), message);
		});
	}

	it("picks the newest release by version, not by position or text", () => {
		assert.equal(
			latestManifestRelease(manifest(release("1.9.0"), release("1.10.0"), release("1.2.0"))).version,
			"1.10.0",
		);
	});
});

describe("runtime updates", () => {
	let box: Sandbox;
	let requested: string[];
	let registry: () => Response;

	beforeEach(() => {
		box = sandbox();
		requested = [];
		registry = () => official(UNAPPROVED);
		// Answers the registry and Google's download host; any other request is recorded and fails.
		mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
			const url = input instanceof Request ? input.url : String(input);
			requested.push(url);
			if (url === REGISTRY) return registry();
			if (url.startsWith("https://dl.google.com/")) return new Response(PAYLOAD);
			throw new Error(`Unexpected request: ${url}`);
		});
	});
	afterEach(() => {
		mock.restoreAll();
		box.dispose();
	});

	function official(version: string, archive = archiveUrl(version)): Response {
		return Response.json({ version, distribution: { binary: { [platformKey()]: { archive } } } });
	}

	const unreachable = (): Response => {
		throw new Error("registry unreachable");
	};

	/** No runtime installed anywhere, and a list with only these releases. */
	function withoutRuntime(...releases: RuntimeRelease[]): void {
		box.env("AGY_ACP_BIN", undefined);
		box.env("HOME", box.dir);
		box.env("USERPROFILE", box.dir);
		box.env("PATH", "");
		const file = path.join(box.dir, "list.json");
		fs.writeFileSync(file, JSON.stringify(manifest(...releases)));
		setBundledRuntimeManifestPath(file);
	}

	/** A managed runtime of this version, as an earlier install left it. */
	function installManaged(version: string): void {
		const asset = release(version).platforms[platformKey()]!;
		const directory = path.join(box.dir, "runtime-root", "current");
		fs.mkdirSync(directory, { recursive: true });
		for (const name of [asset.binaryName, asset.harnessName]) {
			fs.writeFileSync(path.join(directory, name), "x", { mode: 0o755 });
		}
		fs.writeFileSync(
			path.join(directory, "install-integrity.json"),
			JSON.stringify({ version, platform: platformKey(), ...asset }),
		);
	}

	it("inspects the runtime without any request", () => {
		const approved = latestManifestRelease(readBundledRuntimeManifest()).version;
		assert.equal(inspectRuntimeSetup().approvedVersion, approved);
		assert.deepEqual(requested, []);
	});

	it("never reports an externally managed runtime as updatable, and reports an unapproved release as pending", async () => {
		const approved = latestManifestRelease(readBundledRuntimeManifest()).version;
		assert.partialDeepStrictEqual(await checkAntigravityAcpUpdate(true), {
			latestVersion: UNAPPROVED,
			approvedVersion: approved,
			approvalPending: true,
			managed: false,
			updateAvailable: false,
		});
		assert.deepEqual(requested, [REGISTRY]);
	});

	it("compares a managed runtime with the newest bundled release", async () => {
		withoutRuntime(release("1.0.0"), release("1.1.0"));
		installManaged("1.0.0");
		assert.partialDeepStrictEqual(await checkAntigravityAcpUpdate(true), {
			installedVersion: "1.0.0",
			managed: true,
			updateAvailable: true,
		});
		installManaged("1.1.0");
		assert.partialDeepStrictEqual(await checkAntigravityAcpUpdate(true), {
			installedVersion: "1.1.0",
			managed: true,
			updateAvailable: false,
		});
	});

	const outages: Array<[string, () => Response]> = [
		["is unreachable", unreachable],
		["answers with an error", () => new Response("", { status: 503 })],
		["has no build for this platform", () => Response.json({ version: UNAPPROVED, distribution: { binary: {} } })],
	];
	for (const [what, answer] of outages) {
		it(`still checks when the registry ${what}, knowing only the bundled list`, async () => {
			withoutRuntime(release("1.0.0"), release("1.1.0"));
			registry = answer;
			assert.deepEqual(await checkAntigravityAcpUpdate(true), {
				latestVersion: "1.1.0",
				approvedVersion: "1.1.0",
				approvalPending: false,
				officialChecked: false,
				managed: true,
				updateAvailable: true,
			});
		});
	}

	it("reports an older official release without offering it", async () => {
		withoutRuntime(release("1.0.0"), release("1.1.0"));
		registry = () => official("1.0.0");
		assert.deepEqual(await checkAntigravityAcpUpdate(true), {
			latestVersion: "1.0.0",
			approvedVersion: "1.1.0",
			approvalPending: false,
			officialChecked: true,
			managed: true,
			updateAvailable: true,
		});
	});

	it("asks the registry only when forced, and otherwise uses the saved answer", async () => {
		withoutRuntime(release("1.0.0"));
		assert.partialDeepStrictEqual(await checkAntigravityAcpUpdate(), {
			latestVersion: "1.0.0",
			approvedVersion: "1.0.0",
			approvalPending: false,
		});
		assert.deepEqual(requested, []);

		const pending = { latestVersion: UNAPPROVED, approvedVersion: "1.0.0", approvalPending: true };
		assert.partialDeepStrictEqual(await checkAntigravityAcpUpdate(true), pending);
		assert.deepEqual(requested, [REGISTRY]);
		assert.partialDeepStrictEqual(await checkAntigravityAcpUpdate(), pending);
		assert.deepEqual(requested, [REGISTRY]);
	});

	it("keeps the saved answer when a forced check fails", async () => {
		withoutRuntime(release("1.0.0"));
		await checkAntigravityAcpUpdate(true);
		const pending = { latestVersion: UNAPPROVED, approvedVersion: "1.0.0", approvalPending: true };
		for (const [, answer] of outages) {
			registry = answer;
			assert.partialDeepStrictEqual(await checkAntigravityAcpUpdate(true), pending);
		}
		assert.equal(requested.length, 1 + outages.length);
		assert.partialDeepStrictEqual(await checkAntigravityAcpUpdate(), pending);
	});

	it("saves only the version, and ignores a file of an older format", async () => {
		withoutRuntime(release("1.0.0"));
		await checkAntigravityAcpUpdate(true);
		const file = path.join(box.dir, "runtime-root", `pi-roam-antigravity-official-registry-${platformKey()}.json`);
		assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { version: UNAPPROVED });
		fs.writeFileSync(file, JSON.stringify({ checkedAt: Date.now(), version: UNAPPROVED }));
		assert.equal((await checkAntigravityAcpUpdate()).approvalPending, false);
	});

	it("uses the registry's answer, also in later checks, when it cannot be saved", async () => {
		withoutRuntime(release("1.0.0"));
		// A file where the folder should be: nothing can be written under it.
		fs.writeFileSync(path.join(box.dir, "runtime-root"), "");
		const pending = { latestVersion: UNAPPROVED, approvedVersion: "1.0.0", approvalPending: true };
		assert.partialDeepStrictEqual(await checkAntigravityAcpUpdate(true), pending);
		assert.partialDeepStrictEqual(await checkAntigravityAcpUpdate(), pending);
		assert.deepEqual(requested, [REGISTRY]);
	});

	it("refuses to update an externally managed runtime, without any request", async () => {
		await assert.rejects(updateAntigravityAcpRuntime(), /externally managed/u);
		assert.deepEqual(requested, []);
	});

	const answers: Array<[string, () => Response]> = [
		["is unreachable", unreachable],
		["lists an older release", () => official("1.0.0")],
		["lists the same release at another URL", () => official("1.1.0", "https://dl.google.com/elsewhere.zip")],
		["lists a newer, unapproved release", () => official(UNAPPROVED)],
	];
	for (const [what, answer] of answers) {
		it(`updates to the newest bundled release when the registry ${what}, refusing another SHA-256`, async () => {
			withoutRuntime(release("1.0.0"), release("1.1.0"));
			registry = answer;
			// A forced check saves the answer, which must not steer the update either.
			await checkAntigravityAcpUpdate(true);
			requested = [];
			await assert.rejects(updateAntigravityAcpRuntime(), /SHA-256 mismatch/u);
			assert.deepEqual(requested, [archiveUrl("1.1.0")]);
			assert.equal(inspectRuntimeSetup().installed, false);
		});
	}

	it("installs the newest bundled release first, without asking the registry", async () => {
		withoutRuntime(release("1.0.0"), release("1.1.0"));
		await assert.rejects(ensureAntigravityAcpReady(), /SHA-256 mismatch/u);
		assert.deepEqual(requested, [archiveUrl("1.1.0")]);
	});

	// The only test that may start a background update: a process tries one per day.
	it("updates in the background to the newest bundled release, keeping the working one on failure", async () => {
		withoutRuntime(release("1.0.0"), release("1.1.0"));
		installManaged("1.0.0");
		await ensureAntigravityAcpReady();
		await until(() => requested.length > 0, "the background download");
		await until(
			() => !fs.existsSync(path.join(box.dir, "runtime-root", ".update-lock")),
			"the background update's end",
		);
		assert.deepEqual(requested, [archiveUrl("1.1.0")]);
		assert.equal(inspectRuntimeSetup().installedVersion, "1.0.0");
	});

	it("names the version and platform when the newest bundled release has no build for it", async () => {
		const other = platformKey() === "linux-x86_64" ? "linux-aarch64" : "linux-x86_64";
		const asset = {
			...release("1.1.0").platforms[platformKey()]!,
			binaryName: "agy_acp_server.par" as const,
			harnessName: "localharness_external" as const,
		};
		withoutRuntime(release("1.0.0"), { version: "1.1.0", platforms: { [other]: asset } });
		const message = new RegExp(`no Antigravity ACP 1\\.1\\.0 build for ${platformKey()}`, "u");
		await assert.rejects(updateAntigravityAcpRuntime(), message);
		await assert.rejects(ensureAntigravityAcpReady(), message);
		assert.deepEqual(requested, []);
	});

	for (const [what, archiveBytes, message] of [
		["longer", PAYLOAD.length - 1, /exceeded its approved size/u],
		["shorter", PAYLOAD.length + 1, /did not match the bundled runtime list/u],
	] as const) {
		it(`refuses an archive ${what} than approved`, async () => {
			withoutRuntime(release("1.0.0", { archiveBytes }));
			await assert.rejects(updateAntigravityAcpRuntime(), message);
			assert.equal(inspectRuntimeSetup().installed, false);
		});
	}
});
