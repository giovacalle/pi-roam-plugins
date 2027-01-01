// A session card's right-click menu, in a page of a real browser on a real Pi: what it offers, and that a session goes
// only after the confirm. The page is left for real: leaving closes the confirm, which would call a delete under way back.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Workspace } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type ComponentPageOptions, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { homePath, navigate } from "@earendil-works/pi-roam/v1/web";
import type { RailModel } from "@earendil-works/pi-roam/v1/web/coding";
import { waitFor } from "@testing-library/dom";
import { useState } from "react";
import { DeleteConfirm, type Deleting, SessionCard, SessionTabs } from "../session-tabs.tsx";

const BY = { kind: "plugin", plugin: ids.plugin("acme.test") } as const;

/** A page drawing the card of a new session "Trip", live or archived; `steps` logs each `leave`. */
async function cardPage({ live = true, as = "editor" }: { live?: boolean; as?: ComponentPageOptions["as"] } = {}) {
	const page = await componentPage({ as });
	const session = await page.things.makeWorkspace({
		kind: SessionWorkspace.name,
		workspace: page.team,
		name: "Trip",
		input: {},
		by: BY,
	});
	const steps: string[] = [];
	const leave = () => {
		steps.push("left");
		navigate(homePath([], CodingApp));
	};
	function Card() {
		const [deleting, setDeleting] = useState<Deleting>();
		return (
			<>
				<ul>
					<SessionCard
						archive={live}
						leave={leave}
						name="Trip"
						onDelete={setDeleting}
						parent={page.team}
						root={page.pi}
						session={session}
						status="working"
						time={null}
						word="Working"
					>
						{(text) => <div>{text}</div>}
					</SessionCard>
				</ul>
				{deleting === undefined ? null : (
					<DeleteConfirm deleting={deleting} onClose={() => setDeleting(undefined)} working />
				)}
			</>
		);
	}
	page.render(<Card />);
	const called = (method: string) => page.calls.log.filter((call) => call.method === method).length;
	const openMenu = async () => {
		await page.screen.findByRole("button", { name: /^(Archive|Restore) Trip$/ });
		await page.user.click(await page.screen.findByText("Trip"), "right");
		await page.screen.findByRole("menu");
	};
	const items = () => page.screen.getAllByRole("menuitem").map((item) => item.textContent);
	return { page, session, steps, called, openMenu, items };
}

describe("a session card's right-click menu", () => {
	it("offers Archive and Delete… on a live session, and deletes only once confirmed, then leaves it", async () => {
		const { page, session, steps, called, openMenu, items } = await cardPage();
		await openMenu();
		assert.deepEqual(items(), ["Archive", "Delete…"]);

		await page.user.click(page.screen.getByRole("menuitem", { name: "Delete…" }));
		const dialog = await page.screen.findByRole("dialog");
		assert.match(dialog.textContent ?? "", /working now/);
		await page.user.click(page.screen.getByRole("button", { name: "Cancel" }));
		await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
		assert.equal(called("removeWorkspace"), 0);
		assert.deepEqual(steps, []);

		await openMenu();
		await page.user.click(page.screen.getByRole("menuitem", { name: "Delete…" }));
		const removal = page.calls.hold(Workspace, "removeWorkspace");
		await page.user.click(await page.screen.findByRole("button", { name: "Delete" }));
		await removal.made;
		assert.deepEqual(steps, [], "the page stays until the session is gone");
		removal.release();
		await waitFor(() => assert.deepEqual(steps, ["left"]));
		assert.equal(await page.things.workspace(session), undefined);
		await page.loaded();
	});

	it("archives a live session without a confirm", async () => {
		const { page, steps, called, openMenu } = await cardPage();
		await openMenu();
		await page.user.click(page.screen.getByRole("menuitem", { name: "Archive" }));
		await waitFor(() => assert.equal(called("archiveWorkspace"), 1));
		assert.deepEqual(steps, ["left"]);
		await page.loaded();
	});

	it("offers Restore and Delete… on an archived one", async () => {
		const { page, openMenu, items } = await cardPage({ live: false });
		await openMenu();
		assert.deepEqual(items(), ["Restore", "Delete…"]);
		assert.equal(page.screen.queryByRole("button", { name: /^Delete/, hidden: true }), null, "only in the menu");
	});

	it("isn't there for who may not move the session", async () => {
		const { page } = await cardPage({ as: "viewer" });
		const name = await page.screen.findByText("Trip");
		await page.loaded();
		await page.user.click(name, "right");
		await page.loaded();
		assert.equal(page.screen.queryByRole("menu"), null);
		assert.equal(page.screen.queryByRole("button"), null);
	});

	it("keeps the confirm when the session's card leaves the tab under it", async () => {
		const page = await componentPage({ as: "editor" });
		const session = await page.things.makeWorkspace({
			kind: SessionWorkspace.name,
			workspace: page.team,
			name: "Trip",
			input: {},
			by: BY,
		});
		await page.things.setArchived({ parent: page.team, workspace: session, archived: true });
		// The Away tab reads nothing of the model but its root.
		page.render(<SessionTabs model={{ root: page.team } as RailModel} />);
		await page.user.click(await page.screen.findByRole("button", { name: /^Away/ }));
		await page.screen.findByRole("button", { name: "Restore Trip" });
		await page.user.click(page.screen.getByText("Trip"), "right");
		await page.user.click(await page.screen.findByRole("menuitem", { name: "Delete…" }));
		await page.screen.findByRole("dialog");

		// Another tab shown under the open confirm: the card goes, as when its session starts or stops working.
		page.screen.getByRole("button", { name: /^Inbox/, hidden: true }).click();
		await waitFor(() => assert.equal(page.screen.queryByText("Trip"), null));
		await page.user.click(page.screen.getByRole("button", { name: "Delete" }));
		await waitFor(async () => assert.equal(await page.things.workspace(session), undefined));
		await waitFor(() => assert.equal(page.screen.queryByRole("dialog"), null));
		await page.loaded();
	});
});
