// A file's bytes named by the SHA-256 of them: the snapshot a save compares against (server side, Node's crypto).

import { createHash } from "node:crypto";

/** `bytes` as their SHA-256, lower case hex. */
export function hashBytes(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}
