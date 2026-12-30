// The two lines of the chat's tab, after Herdr's. Pure, so they are tested without a page.

/** The working folder's own name; none for a folder Pi Roam made for a session without one (its name is an id). */
export function folderName(folder: string | undefined): string | undefined {
	if (folder === undefined || /[/\\]pi[/\\]scratch[/\\]/i.test(folder)) return undefined;
	return folder.split(/[/\\]/).filter(Boolean).at(-1);
}

/** The first line: `folder/name`. */
export function titleText(folder: string | undefined, name: string): string {
	return folder === undefined ? name : `${folder}/${name}`;
}

/** The second line: `machine - branch`; none while neither is known. */
export function whereText(machine: string | undefined, branch: string | undefined): string | undefined {
	return [machine, branch].filter(Boolean).join(" - ") || undefined;
}
