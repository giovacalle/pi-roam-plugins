// Whether a save may write the file it names: only when the file on disk is still the one the editor opened, named by
// the hash of its bytes (`base`). A save whose `base` is empty (`""`) is a file made anew, allowed only while no file
// is there. Anything else is a conflict the person decides (reload from disk or overwrite). Pure: the machine's read
// and write are the server's.

/** What a save may do: write the file, or stop and report a conflict. */
export type SavePlan = "write" | "conflict";

/**
 * What saving with `base` (the hash of the bytes the edits started from; `""` a file that must not exist yet) may do,
 * `currentHash` the hash of the file's bytes on disk now (`undefined`: no file there).
 */
export function planSave(currentHash: string | undefined, base: string): SavePlan {
	if (base === "") return currentHash === undefined ? "write" : "conflict";
	return currentHash !== undefined && currentHash === base ? "write" : "conflict";
}
