// Where each session worked, kept in this browser while it is live: Pi Roam lets nobody read an archived session, so
// the Away cards show what was last seen here.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";

const KEY = "pi-roam-layout.session-facts";
export const MAX_KEPT = 500;

/** What an archived session's card shows. Kept with no folder: the session had none. */
export type KeptFacts = {
	readonly folder?: string | undefined;
	readonly folderPath?: string | undefined;
	readonly machine?: string | undefined;
	readonly branch?: string | undefined;
};

/** What a live card knows now. */
export type SeenFacts = KeptFacts & {
	/** Folder and machine are in. */
	readonly placed: boolean;
	/** The branch was read there, also when there is none. */
	readonly branchRead: boolean;
};

export type KeptSessions = Readonly<Record<string, KeptFacts>>;

const FIELDS = ["folder", "folderPath", "machine", "branch"] as const;

/** `kept` with what `session`'s card sees, the oldest dropped past the limit; `kept` itself when nothing changed. */
export function keepFacts(kept: KeptSessions, session: string, seen: SeenFacts): KeptSessions {
	if (!seen.placed) return kept;
	const { [session]: before, ...others } = kept;
	const samePlace = before?.folderPath === seen.folderPath && before?.machine === seen.machine;
	const next: KeptFacts = {
		folder: seen.folder,
		folderPath: seen.folderPath,
		machine: seen.machine,
		branch: seen.branchRead || !samePlace ? seen.branch : before?.branch,
	};
	if (before !== undefined && FIELDS.every((field) => before[field] === next[field])) return kept;
	return Object.fromEntries([...Object.entries(others), [session, next] as const].slice(-MAX_KEPT));
}

/** The stored text's sessions; none when it is missing or broken. */
export function parseKept(text: string | null): KeptSessions {
	let stored: unknown;
	try {
		stored = JSON.parse(text ?? "{}");
	} catch {
		return {};
	}
	if (!isRecord(stored)) return {};
	const kept: Record<string, KeptFacts> = {};
	for (const [session, facts] of Object.entries(stored)) {
		if (!isRecord(facts)) continue;
		kept[session] = Object.fromEntries(
			FIELDS.filter((field) => typeof facts[field] === "string").map((field) => [field, facts[field]]),
		);
	}
	return kept;
}

export function loadKept(): KeptSessions {
	try {
		return parseKept(localStorage.getItem(KEY));
	} catch {
		return {};
	}
}

export function saveSeen(session: WorkspaceId, seen: SeenFacts): void {
	const kept = loadKept();
	const next = keepFacts(kept, session, seen);
	if (next === kept) return;
	try {
		localStorage.setItem(KEY, JSON.stringify(next));
	} catch {
		// Storage is off or full: the Away card stays without its place.
	}
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
