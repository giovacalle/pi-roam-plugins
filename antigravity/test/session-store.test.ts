import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { AcpSessionStore, resolveSessionStorePath } from "../core/acp/session-store.ts";
import { setDataDir } from "../core/paths.ts";
import { sandbox } from "./helpers.ts";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("AcpSessionStore", () => {
	it("persists, replaces, and removes Pi-to-ACP bindings", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "antigravity-sessions-"));
		roots.push(root);
		const file = path.join(root, "sessions.json");
		const store = new AcpSessionStore(file);
		store.save({
			piSessionId: "pi-1",
			acpSessionId: "acp-1",
			acpModelId: "gemini-low",
			credentialId: "ambient",
			cwd: "/tmp/project",
			messageCount: 2,
			historyFingerprint: "abc",
			lastActive: Date.now(),
		});
		assert.equal(new AcpSessionStore(file).get("pi-1")?.acpSessionId, "acp-1");
		store.save({ ...store.get("pi-1")!, acpSessionId: "acp-2", lastActive: Date.now() });
		assert.equal(store.get("pi-1")?.acpSessionId, "acp-2");
		const record = store.get("pi-1")!;
		store.remove("pi-1", "acp-1");
		assert.equal(store.get("pi-1")?.acpSessionId, "acp-2");
		store.remove("pi-1", "acp-2");
		assert.equal(store.get("pi-1"), undefined);
		store.save({ ...record, lastActive: Date.now() });
		store.remove("pi-1");
		assert.equal(store.get("pi-1"), undefined);
	});

	it("ignores malformed records", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "antigravity-sessions-"));
		roots.push(root);
		const file = path.join(root, "sessions.json");
		fs.writeFileSync(file, '[{"piSessionId":"bad"}]');
		assert.equal(new AcpSessionStore(file).get("bad"), undefined);
	});

	it("keeps its file in the plugin's data folder, one per folder", () => {
		const box = sandbox();
		try {
			assert.equal(resolveSessionStorePath(), path.join(box.dataDir, "sessions.json"));
			const record = {
				piSessionId: "shared-id",
				acpModelId: "auto",
				credentialId: "ambient",
				cwd: box.dir,
				messageCount: 1,
				historyFingerprint: "one",
				lastActive: Date.now(),
			};
			const first = new AcpSessionStore();
			first.save({ ...record, acpSessionId: "folder-one" });
			setDataDir(path.join(box.dir, "other"));
			const second = new AcpSessionStore();
			assert.equal(second.get("shared-id"), undefined);
			second.save({ ...record, acpSessionId: "folder-two" });
			assert.equal(first.get("shared-id")?.acpSessionId, "folder-one");
			assert.equal(second.get("shared-id")?.acpSessionId, "folder-two");
		} finally {
			box.dispose();
		}
	});
});
