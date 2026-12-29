// Whether a save may write the file it names: only when the file on disk is still the one the editor opened, named by
// the hash of its bytes (`base`). A save whose `base` is empty (`""`) is a file made anew, allowed only while no file
// is there. A file whose bytes can't be compared (too large to read and hash, so no snapshot) is never written: the
// conflict lets the person decide with the file's real state in sight. Pure: the machine's read and write are the
// server's.

/** What a save may do: write the file, or stop and report a conflict. */
export type SavePlan = "write" | "conflict";

/** What is on disk now, as a save compares against it. */
export type Current =
	/** No file there. */
	| { readonly kind: "missing" }
	/** A file there, its bytes named by their SHA-256. */
	| { readonly kind: "bytes"; readonly hash: string }
	/** A file there whose bytes are not read (too large): its state can't be compared. */
	| { readonly kind: "unreadable" };

/**
 * What saving with `base` (the hash of the bytes the edits started from; `""` a file that must not exist yet) may do,
 * `current` what is on disk now.
 */
export function planSave(current: Current, base: string): SavePlan {
	if (current.kind === "unreadable") return "conflict";
	const hash = current.kind === "bytes" ? current.hash : undefined;
	if (base === "") return hash === undefined ? "write" : "conflict";
	return hash !== undefined && hash === base ? "write" : "conflict";
}
