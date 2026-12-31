import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { Open, type File as ZipFile } from "unzipper";

import type { RuntimeUpdateMode } from "../constants.ts";
import { runtimeRoot } from "../paths.ts";
import { type AntigravityLaunch, resolveAntigravityAcpLaunch } from "./antigravity.ts";
import { AntigravityAcpConnection } from "./connection.ts";
import { fileBackedAcpEnvironment, providerAcpDirectory } from "./credential-storage.ts";
import { AntigravityAcpError } from "./errors.ts";
import {
	compareRuntimeVersions,
	latestManifestRelease,
	type RuntimeReleaseAsset,
	readBundledRuntimeManifest,
} from "./runtime-manifest.ts";
import { runtimeSetupError } from "./setup-errors.ts";

const execFileAsync = promisify(execFile);
const REGISTRY_URL = "https://raw.githubusercontent.com/agentclientprotocol/registry/main/antigravity-acp/agent.json";
const INSTALL_TIMEOUT_MS = 45 * 60_000;
const VALIDATION_TIMEOUT_MS = 90_000;
const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60_000;
const LOCK_POLL_MS = 250;
const LOCK_STALE_MS = INSTALL_TIMEOUT_MS + 5 * 60_000;
let inFlight: Promise<void> | undefined;
// Per-process memo: a failed or completed update check is not retried before the next interval.
let nextUpdateCheckAt = 0;
let backgroundUpdate: Promise<void> | undefined;
// Registry answers whose cache file could not be written, by that file: later checks in this process still use them.
const unsavedOfficialVersions = new Map<string, string>();

export interface ResolvedRuntimeRelease extends RuntimeReleaseAsset {
	version: string;
	platform: string;
}

interface RuntimeInstallRecord {
	version: string;
	platform: string;
	archive: string;
	archiveSha256: string;
	archiveBytes: number;
	binaryName: string;
	binaryBytes: number;
	harnessName: string;
	harnessBytes: number;
	installedAt: string;
}

export interface RuntimeSetupStatus {
	installed: boolean;
	launch?: AntigravityLaunch;
	installedVersion?: string;
	approvedVersion: string;
	updateAvailable: boolean;
	updateMode: RuntimeUpdateMode;
	platform: string;
	musl: boolean;
}

export interface RuntimeUpdateStatus {
	installedVersion?: string;
	latestVersion: string;
	approvedVersion: string;
	updateAvailable: boolean;
	/** The official registry lists a release newer than every bundled one; approvedVersion remains installable. */
	approvalPending: boolean;
	/** The official registry answered during this call (a saved answer or a failed read: false). */
	officialChecked: boolean;
	managed: boolean;
	launch?: AntigravityLaunch;
}

export function inspectRuntimeSetup(options?: { updateMode?: RuntimeUpdateMode }): RuntimeSetupStatus {
	let launch: AntigravityLaunch | undefined;
	try {
		launch = resolveAntigravityAcpLaunch();
	} catch {
		// Not installed.
	}
	const key = platformKey();
	const installedVersion =
		launch?.source === "managed" ? readInstallRecord(path.dirname(launch.command))?.version : undefined;
	const approvedVersion = latestManifestRelease(readBundledRuntimeManifest()).version;
	return {
		installed: launch !== undefined,
		...(launch ? { launch } : {}),
		...(installedVersion ? { installedVersion } : {}),
		approvedVersion,
		updateAvailable: installedVersion !== undefined && compareRuntimeVersions(installedVersion, approvedVersion) < 0,
		updateMode: options?.updateMode ?? "automatic",
		platform: key,
		musl: isMuslLinux(),
	};
}

export function ensureAntigravityAcpReady(
	onProgress?: (message: string) => void,
	options?: { updateMode?: RuntimeUpdateMode; dataDir?: string },
): Promise<void> {
	inFlight ??= ensureOnce(onProgress, options).finally(() => {
		inFlight = undefined;
	});
	return inFlight;
}

/** Compares the runtime with the bundled list. Only `force` asks the official registry; otherwise its saved answer is used. */
export async function checkAntigravityAcpUpdate(force = false): Promise<RuntimeUpdateStatus> {
	const key = platformKey();
	const approved = latestManifestRelease(readBundledRuntimeManifest());
	let launch: AntigravityLaunch | undefined;
	try {
		launch = resolveAntigravityAcpLaunch();
	} catch {
		// Missing runtimes are install candidates.
	}
	const installedVersion =
		launch?.source === "managed" ? readInstallRecord(path.dirname(launch.command))?.version : undefined;
	const managed = launch === undefined || launch.source === "managed";
	const official = await knownOfficialVersion(key, force);
	return {
		...(installedVersion ? { installedVersion } : {}),
		latestVersion: official.version ?? approved.version,
		approvedVersion: approved.version,
		updateAvailable:
			managed && (installedVersion === undefined || compareRuntimeVersions(installedVersion, approved.version) < 0),
		approvalPending: official.version !== undefined && compareRuntimeVersions(approved.version, official.version) < 0,
		officialChecked: official.checked,
		managed,
		...(launch ? { launch } : {}),
	};
}

export async function updateAntigravityAcpRuntime(
	onProgress?: (message: string) => void,
	options?: { dataDir?: string },
): Promise<{ version: string; changed: boolean; binary: string }> {
	configureDefaultAuth(options?.dataDir);
	const selected = inspectRuntimeSetup().launch;
	if (selected && selected.source !== "managed") {
		throw new AntigravityAcpError(
			"spawn",
			"The selected Antigravity ACP runtime is externally managed. Update it with its own installer; no managed runtime was installed.",
		);
	}
	const release = approvedRuntimeRelease();
	onProgress?.(`Using the bundled runtime list for Antigravity ACP ${release.version}.`);
	return installRuntime(release, onProgress);
}

async function ensureOnce(
	onProgress?: (message: string) => void,
	options?: { updateMode?: RuntimeUpdateMode; dataDir?: string },
): Promise<void> {
	configureDefaultAuth(options?.dataDir);
	let launch: AntigravityLaunch | undefined;
	try {
		launch = resolveAntigravityAcpLaunch();
	} catch {
		// Install the latest approved release below.
	}

	if (launch && launch.source !== "managed") return;
	if (launch) {
		// Local launch repair is cheap and runs on every check; only the network is skipped.
		repairRuntimeExecutablePermissions(path.dirname(launch.command));
		// A working runtime never waits for the network; updates land for later spawns.
		if ((options?.updateMode ?? "automatic") === "automatic") updateInBackground(launch);
		return;
	}

	await installRuntime(approvedRuntimeRelease(), onProgress);
}

function updateInBackground(launch: AntigravityLaunch): void {
	if (backgroundUpdate || Date.now() < nextUpdateCheckAt) return;
	nextUpdateCheckAt = Date.now() + UPDATE_CHECK_INTERVAL_MS;
	backgroundUpdate = (async () => {
		const release = approvedRuntimeRelease();
		const installedVersion = readInstallRecord(path.dirname(launch.command))?.version;
		if (installedVersion && compareRuntimeVersions(installedVersion, release.version) >= 0) return;
		await installRuntime(release);
	})()
		// Download outages must not disable a working managed runtime.
		.catch(() => undefined)
		.finally(() => {
			backgroundUpdate = undefined;
		});
}

/** The only release ever installed: the newest in the bundled list. The registry has no say in it. */
function approvedRuntimeRelease(): ResolvedRuntimeRelease {
	const key = platformKey();
	const { version, platforms } = latestManifestRelease(readBundledRuntimeManifest());
	const asset = platforms[key];
	if (!asset) throw new Error(`The bundled runtime list has no Antigravity ACP ${version} build for ${key}`);
	return { version, platform: key, ...asset };
}

/**
 * The version the official registry lists, only to tell whether a newer release exists. Without `force` there is no
 * request; a failed request keeps the answer saved before, if any.
 */
async function knownOfficialVersion(
	key: string,
	force: boolean,
): Promise<{ readonly version: string | undefined; readonly checked: boolean }> {
	if (force) {
		try {
			return { version: await fetchOfficialVersion(key), checked: true };
		} catch {
			// The registry is informational: an outage never fails a check.
		}
	}
	return { version: readCachedOfficialVersion(key), checked: false };
}

async function fetchOfficialVersion(key: string): Promise<string> {
	const response = await fetch(REGISTRY_URL, { signal: AbortSignal.timeout(15_000) });
	if (!response.ok) throw new Error(`ACP registry returned HTTP ${response.status}`);
	const document = JSON.parse(await readBoundedText(response, 256 * 1024)) as {
		version?: unknown;
		distribution?: { binary?: Record<string, { archive?: unknown }> };
	};
	if (typeof document.version !== "string") throw new Error("ACP registry version is missing");
	compareRuntimeVersions(document.version, document.version);
	if (!document.distribution?.binary?.[key]?.archive) throw new Error(`ACP registry has no ${key} artifact`);
	cacheOfficialVersion(key, document.version);
	return document.version;
}

async function installRuntime(
	release: ResolvedRuntimeRelease,
	onProgress?: (message: string) => void,
): Promise<{ version: string; changed: boolean; binary: string }> {
	try {
		if (isMuslLinux()) {
			throw new Error(
				"Google publishes a glibc Linux binary; Alpine/musl is not supported. Use a glibc container or AGY_ACP_BIN override.",
			);
		}
		onProgress?.(`Preparing Antigravity ACP ${release.version}…`);
		const root = runtimeRoot();
		return await withInstallLock(root, async () => {
			adoptLegacyCurrentRelease(root, release);
			const current = currentManagedRecord(root);
			if (
				current?.record.archiveSha256 === release.archiveSha256 &&
				isInstalledRelease(path.dirname(current.binary), release)
			) {
				return { version: current.record.version, changed: false, binary: current.binary };
			}
			if (current && compareRuntimeVersions(current.record.version, release.version) > 0) {
				return { version: current.record.version, changed: false, binary: current.binary };
			}

			const destination = path.join(root, "versions", release.archiveSha256);
			const binary = path.join(destination, release.binaryName);
			const destinationValid = isInstalledRelease(destination, release);
			const changed = current?.record.archiveSha256 !== release.archiveSha256 || !destinationValid;
			if (!destinationValid) await installRelease(destination, release, onProgress);
			pointCurrentAt(root, destination);
			onProgress?.(`Antigravity ACP ${release.version} is ready.`);
			return { version: release.version, changed, binary };
		});
	} catch (cause) {
		throw runtimeSetupError(cause, release);
	}
}

async function installRelease(
	destination: string,
	release: ResolvedRuntimeRelease,
	onProgress?: (message: string) => void,
): Promise<void> {
	const versions = path.dirname(destination);
	fs.mkdirSync(versions, { recursive: true, mode: 0o700 });
	const staging = fs.mkdtempSync(path.join(versions, ".install-"));
	const archive = path.join(staging, "download.zip");
	const runtime = path.join(staging, "runtime");
	fs.mkdirSync(runtime, { mode: 0o700 });
	try {
		onProgress?.("Downloading the Antigravity ACP server (this is a large download)…");
		const archiveSha256 = await download(release, archive, onProgress);
		if (archiveSha256 !== release.archiveSha256) throw new Error("Antigravity ACP archive SHA-256 mismatch");
		onProgress?.("Extracting the verified Antigravity ACP runtime…");
		await extractRuntimeArchive(archive, runtime, release);
		fs.rmSync(archive, { force: true });
		if (process.platform !== "win32") {
			fs.chmodSync(path.join(runtime, release.binaryName), 0o755);
			fs.chmodSync(path.join(runtime, release.harnessName), 0o755);
		}
		if (process.platform === "darwin") {
			await Promise.all(
				[release.binaryName, release.harnessName].map((name) =>
					execFileAsync("xattr", ["-d", "com.apple.quarantine", path.join(runtime, name)]).catch(() => undefined),
				),
			);
		}
		onProgress?.("Starting the downloaded runtime for ACP validation…");
		await validateRuntime(runtime, release);
		const record: RuntimeInstallRecord = {
			version: release.version,
			platform: release.platform,
			archive: release.archive,
			archiveSha256: release.archiveSha256,
			archiveBytes: release.archiveBytes,
			binaryName: release.binaryName,
			binaryBytes: release.binaryBytes,
			harnessName: release.harnessName,
			harnessBytes: release.harnessBytes,
			installedAt: new Date().toISOString(),
		};
		fs.writeFileSync(path.join(runtime, "install-integrity.json"), `${JSON.stringify(record, null, 2)}\n`, {
			mode: 0o600,
		});
		try {
			fs.renameSync(runtime, destination);
		} catch (error) {
			if (!isInstalledRelease(destination, release)) throw error;
		}
	} finally {
		// A stream aborted mid-write can still be creating the file it was writing: a retry clears ENOTEMPTY.
		fs.rmSync(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
	}
}

async function extractRuntimeArchive(
	archivePath: string,
	destination: string,
	release: ResolvedRuntimeRelease,
): Promise<void> {
	const archive = await Open.file(archivePath);
	validateRuntimeArchiveEntries(archive.files, release);
	const expected = new Map<string, number>([
		[release.binaryName, release.binaryBytes],
		[release.harnessName, release.harnessBytes],
	]);
	for (const entry of archive.files) {
		const size = expected.get(entry.path)!;
		await pipeline(
			entry.stream(),
			fs.createWriteStream(path.join(destination, entry.path), { flags: "wx", mode: 0o600 }),
		);
		if (fs.statSync(path.join(destination, entry.path)).size !== size) {
			throw new Error(`ACP archive file was truncated: ${entry.path}`);
		}
	}
}

export function validateRuntimeArchiveEntries(
	entries: Array<Pick<ZipFile, "type" | "path" | "compressionMethod" | "uncompressedSize">>,
	release: RuntimeReleaseAsset,
): void {
	const expected = new Map<string, number>([
		[release.binaryName, release.binaryBytes],
		[release.harnessName, release.harnessBytes],
	]);
	if (entries.length !== expected.size) throw new Error("ACP archive contains an unexpected number of files");
	for (const entry of entries) {
		const size = expected.get(entry.path);
		if (
			size === undefined ||
			entry.type !== "File" ||
			entry.path.includes("/") ||
			entry.path.includes("\\") ||
			(entry.compressionMethod !== 0 && entry.compressionMethod !== 8) ||
			entry.uncompressedSize !== size
		) {
			throw new Error("ACP archive contains an unexpected, unsafe, or incorrectly sized file");
		}
		expected.delete(entry.path);
	}
	if (expected.size !== 0) throw new Error("ACP archive is missing a required runtime file");
}

export function isExpectedRuntimeIdentity(
	initialized: {
		protocolVersion: number;
		agentInfo?: { name: string; version: string } | null;
	},
	releaseVersion: string,
): boolean {
	// Google reports the release as "agy_acp_server_<semver>" even though the
	// registry and the bundled runtime list use bare semver. Accept both representations,
	// but keep the agent name and complete version match strict.
	const reportedVersion = initialized.agentInfo?.version;
	return (
		initialized.protocolVersion === 1 &&
		initialized.agentInfo?.name === "antigravity-acp" &&
		(reportedVersion === releaseVersion || reportedVersion === `agy_acp_server_${releaseVersion}`)
	);
}

async function validateRuntime(directory: string, release: ResolvedRuntimeRelease): Promise<void> {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "pi-acp-validation-"));
	const env = fileBackedAcpEnvironment(home);
	delete env.GEMINI_API_KEY;
	let connection: AntigravityAcpConnection | undefined;
	try {
		connection = new AntigravityAcpConnection({
			cwd: directory,
			command: path.join(directory, release.binaryName),
			args: release.args,
			env,
			initializeTimeoutMs: VALIDATION_TIMEOUT_MS,
			operationTimeoutMs: VALIDATION_TIMEOUT_MS,
		});
		const initialized = await connection.initialize();
		if (!isExpectedRuntimeIdentity(initialized, release.version)) {
			throw new Error("Downloaded runtime did not identify as the expected Antigravity ACP release");
		}
	} finally {
		try {
			await connection?.close();
		} finally {
			fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	}
}

async function download(
	release: ResolvedRuntimeRelease,
	destination: string,
	onProgress?: (message: string) => void,
): Promise<string> {
	const response = await fetch(release.archive, { signal: AbortSignal.timeout(INSTALL_TIMEOUT_MS) });
	if (!response.ok || !response.body) throw new Error(`ACP server download returned HTTP ${response.status}`);
	const hash = createHash("sha256");
	let received = 0;
	let lastReported = 0;
	const progress = new TransformStream<Uint8Array, Uint8Array>({
		transform(chunk, controller) {
			received += chunk.byteLength;
			if (received > release.archiveBytes) throw new Error("ACP server download exceeded its approved size");
			hash.update(chunk);
			const percent = Math.floor((received / release.archiveBytes) * 100);
			if (percent >= lastReported + 10) {
				lastReported = percent;
				onProgress?.(`Downloading Antigravity ACP: ${percent}%`);
			}
			controller.enqueue(chunk);
		},
	});
	await pipeline(response.body.pipeThrough(progress), fs.createWriteStream(destination, { mode: 0o600 }));
	if (received !== release.archiveBytes)
		throw new Error("ACP server download size did not match the bundled runtime list");
	return hash.digest("hex");
}

function isInstalledRelease(directory: string, release: ResolvedRuntimeRelease): boolean {
	const record = readInstallRecord(directory);
	return (
		record?.version === release.version &&
		record.platform === release.platform &&
		record.archive === release.archive &&
		record.archiveSha256 === release.archiveSha256 &&
		record.archiveBytes === release.archiveBytes &&
		record.binaryName === release.binaryName &&
		record.binaryBytes === release.binaryBytes &&
		record.harnessName === release.harnessName &&
		record.harnessBytes === release.harnessBytes &&
		validRuntimeFile(path.join(directory, release.binaryName), release.binaryBytes) &&
		validRuntimeFile(path.join(directory, release.harnessName), release.harnessBytes)
	);
}

function readInstallRecord(directory: string): RuntimeInstallRecord | undefined {
	try {
		const file = path.join(directory, "install-integrity.json");
		if (fs.statSync(file).size > 8 * 1024) return undefined;
		const value = JSON.parse(fs.readFileSync(file, "utf8")) as RuntimeInstallRecord;
		if (
			typeof value.version !== "string" ||
			typeof value.platform !== "string" ||
			typeof value.archiveSha256 !== "string" ||
			typeof value.binaryName !== "string" ||
			typeof value.harnessName !== "string"
		) {
			return undefined;
		}
		compareRuntimeVersions(value.version, value.version);
		return value;
	} catch {
		return undefined;
	}
}

export function adoptLegacyCurrentRelease(root: string, release: ResolvedRuntimeRelease): void {
	const directory = path.join(root, "current");
	const file = path.join(directory, "install-integrity.json");
	try {
		const legacy = JSON.parse(fs.readFileSync(file, "utf8")) as {
			version?: unknown;
			platform?: unknown;
			archiveSha256?: unknown;
			installedAt?: unknown;
		};
		if (
			legacy.version !== release.version ||
			legacy.platform !== release.platform ||
			legacy.archiveSha256 !== release.archiveSha256 ||
			!validRuntimeFile(path.join(directory, release.binaryName), release.binaryBytes) ||
			!validRuntimeFile(path.join(directory, release.harnessName), release.harnessBytes)
		) {
			return;
		}
		const record: RuntimeInstallRecord = {
			version: release.version,
			platform: release.platform,
			archive: release.archive,
			archiveSha256: release.archiveSha256,
			archiveBytes: release.archiveBytes,
			binaryName: release.binaryName,
			binaryBytes: release.binaryBytes,
			harnessName: release.harnessName,
			harnessBytes: release.harnessBytes,
			installedAt: typeof legacy.installedAt === "string" ? legacy.installedAt : new Date().toISOString(),
		};
		const temporary = `${file}.${process.pid}.tmp`;
		fs.writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
		fs.renameSync(temporary, file);
	} catch {
		// A legacy install is adopted only when every field of the approved release can be proven.
	}
}

function currentManagedRecord(root: string): { record: RuntimeInstallRecord; binary: string } | undefined {
	const current = path.join(root, "current");
	const record = readInstallRecord(current);
	if (!record) return undefined;
	const binary = path.join(current, record.binaryName);
	return validRuntimeFile(binary, record.binaryBytes) ? { record, binary } : undefined;
}

function readCachedOfficialVersion(key: string): string | undefined {
	const file = officialCachePath(key);
	const unsaved = unsavedOfficialVersions.get(file);
	if (unsaved !== undefined) return unsaved;
	try {
		if (fs.statSync(file).size > 256 * 1024) return undefined;
		const { version, ...others } = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
		// Any other field marks a file of an older format.
		if (typeof version !== "string" || Object.keys(others).length > 0) return undefined;
		compareRuntimeVersions(version, version);
		return version;
	} catch {
		return undefined;
	}
}

function cacheOfficialVersion(key: string, version: string): void {
	const file = officialCachePath(key);
	try {
		fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
		const temporary = `${file}.${process.pid}.tmp`;
		fs.writeFileSync(temporary, `${JSON.stringify({ version }, null, 2)}\n`, { mode: 0o600 });
		fs.renameSync(temporary, file);
		unsavedOfficialVersions.delete(file);
	} catch {
		// A folder that cannot be written must not lose a good answer.
		unsavedOfficialVersions.set(file, version);
	}
}

function officialCachePath(key: string): string {
	// A name of this plugin's own: the CLI provider keeps its own registry cache beside it in a different format.
	return path.join(runtimeRoot(), `pi-roam-antigravity-official-registry-${key}.json`);
}

async function withInstallLock<T>(root: string, operation: () => Promise<T>): Promise<T> {
	fs.mkdirSync(root, { recursive: true, mode: 0o700 });
	const lock = path.join(root, ".update-lock");
	const deadline = Date.now() + INSTALL_TIMEOUT_MS;
	for (;;) {
		try {
			fs.mkdirSync(lock, { mode: 0o700 });
			fs.writeFileSync(path.join(lock, "owner.json"), JSON.stringify({ pid: process.pid, createdAt: Date.now() }), {
				mode: 0o600,
			});
			break;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			if (isStaleLock(lock)) {
				fs.rmSync(lock, { recursive: true, force: true });
				continue;
			}
			if (Date.now() >= deadline) throw new Error("Timed out waiting for another ACP runtime update");
			await delay(LOCK_POLL_MS);
		}
	}
	try {
		return await operation();
	} finally {
		fs.rmSync(lock, { recursive: true, force: true });
	}
}

function isStaleLock(lock: string): boolean {
	try {
		const value = JSON.parse(fs.readFileSync(path.join(lock, "owner.json"), "utf8")) as {
			pid?: unknown;
			createdAt?: unknown;
		};
		if (typeof value.createdAt !== "number" || Date.now() - value.createdAt > LOCK_STALE_MS) return true;
		if (typeof value.pid !== "number") return true;
		try {
			process.kill(value.pid, 0);
			return false;
		} catch {
			return true;
		}
	} catch {
		try {
			return Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS;
		} catch {
			return true;
		}
	}
}

export function repairRuntimeExecutablePermissions(
	directory: string,
	platform: NodeJS.Platform = process.platform,
): string[] {
	if (platform === "win32") return [];
	const repaired: string[] = [];
	for (const name of ["agy_acp_server.par", "localharness_external"] as const) {
		const file = path.join(directory, name);
		let stat: fs.Stats;
		try {
			stat = fs.lstatSync(file);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") {
				throw new Error(`Managed ACP runtime payload is missing: ${name}`);
			}
			throw error;
		}
		if (!stat.isFile()) throw new Error(`Managed ACP runtime payload is not a regular file: ${name}`);
		const permissions = stat.mode & 0o777;
		const executablePermissions = permissions | ((permissions & 0o444) >> 2);
		if (permissions !== executablePermissions) {
			fs.chmodSync(file, executablePermissions);
			repaired.push(name);
		}
	}
	return repaired;
}

function pointCurrentAt(root: string, destination: string): void {
	const current = path.join(root, "current");
	const temporary = path.join(root, `.current-${process.pid}`);
	fs.rmSync(temporary, { recursive: true, force: true });
	fs.symlinkSync(
		process.platform === "win32" ? destination : path.relative(root, destination),
		temporary,
		process.platform === "win32" ? "junction" : "dir",
	);
	try {
		// rename(2) replaces a symlink atomically, so readers always resolve a complete install.
		fs.renameSync(temporary, current);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (!["EISDIR", "ENOTDIR", "ENOTEMPTY", "EEXIST", "EPERM"].includes(code ?? "")) throw error;
		// A legacy directory or a Windows junction cannot be replaced in place; move it
		// aside instead of deleting it first so the window without current stays minimal.
		const previous = path.join(root, `.current-previous-${process.pid}`);
		fs.rmSync(previous, { recursive: true, force: true });
		fs.renameSync(current, previous);
		try {
			fs.renameSync(temporary, current);
		} catch (publishError) {
			// Put the old pointer back so a failed swap never leaves current missing.
			fs.renameSync(previous, current);
			throw publishError;
		}
		fs.rmSync(previous, { recursive: true, force: true });
	}
}

function configureDefaultAuth(dataDirOverride?: string): void {
	const directory = providerAcpDirectory(dataDirOverride);
	const settingsFile = path.join(directory, "settings.json");
	const tokenFile = path.join(directory, "acp_token.json");
	if (fs.existsSync(tokenFile)) return;
	let settings: Record<string, unknown> = {};
	try {
		settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as Record<string, unknown>;
		if (settings.auth && typeof settings.auth === "object") return;
	} catch {
		// Create or repair settings below.
	}
	fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
	const type = process.env.GEMINI_API_KEY ? "gemini-api-key" : "oauth-personal";
	fs.writeFileSync(settingsFile, `${JSON.stringify({ ...settings, auth: { type } }, null, 2)}\n`, { mode: 0o600 });
}

export function platformKey(): string {
	if (!(process.platform === "linux" || process.platform === "darwin" || process.platform === "win32")) {
		throw new Error(`Unsupported Antigravity ACP platform: ${process.platform}`);
	}
	if (process.arch !== "x64" && process.arch !== "arm64") {
		throw new Error(`Unsupported Antigravity ACP architecture: ${process.arch}`);
	}
	const platform = process.platform === "darwin" ? "darwin" : process.platform === "win32" ? "windows" : "linux";
	const architecture = process.arch === "arm64" ? "aarch64" : "x86_64";
	return `${platform}-${architecture}`;
}

export function isMuslLinux(): boolean {
	if (process.platform !== "linux") return false;
	if (fs.existsSync("/etc/alpine-release")) return true;
	const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined;
	return !report?.header?.glibcVersionRuntime;
}

function validRuntimeFile(file: string, bytes: number): boolean {
	try {
		const stat = fs.statSync(file);
		return stat.isFile() && stat.size === bytes && (process.platform === "win32" || (stat.mode & 0o111) !== 0);
	} catch {
		return false;
	}
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
	if (!response.body) throw new Error("Response body is missing");
	const reader = response.body.getReader();
	const decoder = new TextDecoder("utf-8", { fatal: true });
	let text = "";
	let bytes = 0;
	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			if (!value) continue;
			bytes += value.byteLength;
			if (bytes > maxBytes) throw new Error(`Response exceeds ${maxBytes} bytes`);
			text += decoder.decode(value, { stream: true });
		}
		text += decoder.decode();
		return text;
	} finally {
		reader.releaseLock();
	}
}

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, ms);
		timer.unref?.();
	});
}
