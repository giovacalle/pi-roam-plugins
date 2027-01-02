// A session card's right-click menu and the Away tab's mark-based archiving, in a real browser on a real Pi:
// - Right-click Archive/Restore/Delete… and keeping the Delete confirm when tabs switch under it.
// - Archiving sets per-person Away marks so clicking an Away card opens the session directly without restoring first.
// - New activity on a mark-away session wakes it out of Away automatically.
// - Clicking a legacy natively archived session converts it to mark-away and opens it without landing it in Inbox.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type EpochMs, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type ComponentPageOptions, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { homePath, navigate, useLinks } from "@earendil-works/pi-roam/v1/web";
import type { RailModel, RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { waitFor } from "@testing-library/dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { DeleteConfirm, type Deleting, SessionCard, SessionTabs } from "../session-tabs.tsx";
import { SpacesRailView } from "../spaces.tsx";

const BY = { kind: "plugin", plugin: ids.plugin("acme.test") } as const;

function Tabs({ root, selected }: { readonly root: WorkspaceId; readonly selected?: WorkspaceId }) {
	const links = useLinks();
	const model = useMemo(
		() =>
			({
				root,
				state: {
					useSelected: (row: RailRow) => row.kind === "workspace" && row.workspace === selected,
				},
				linkOf: (row: RailRow) =>
					row.kind === "workspace"
						? links.href({ kind: "workspace", workspace: row.workspace })
						: homePath([], CodingApp),
				press: () => {},
			}) as unknown as RailModel,
		[links, root, selected],
	);
	return <SessionTabs model={model} />;
}

/** A page drawing the card of a new session "Trip", live or archived; `steps` logs each `move` and `leave`. */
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
	const move = () => {
		steps.push(live ? "archived" : "restored");
		if (live) leave();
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
						onMove={as === "viewer" ? undefined : move}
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
		const { page, steps, openMenu } = await cardPage();
		await openMenu();
		await page.user.click(page.screen.getByRole("menuitem", { name: "Archive" }));
		await waitFor(() => assert.deepEqual(steps, ["archived", "left"]));
		await page.loaded();
	});

	it("offers Restore and Delete… on an archived one", async () => {
		const { page, openMenu, items } = await cardPage({ live: false });
		await openMenu();
		assert.deepEqual(items(), ["Restore", "Delete…"]);
		assert.equal(page.screen.queryByRole("button", { name: /^Delete/, hidden: true }), null, "only in the menu");
	});

	it("isn't there when neither move nor delete is offered", async () => {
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
		page.render(<Tabs root={page.team} />);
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

	it("leaves the open session when clicking empty sidebar space, but not on tabs, cards, or menu dismiss", async () => {
		const page = await componentPage({
			as: "owner",
			address: async (world, things) => {
				const active = await things.makeWorkspace({
					kind: SessionWorkspace.name,
					workspace: world.pi,
					name: "Active",
					input: {},
					by: BY,
				});
				const away = await things.makeWorkspace({
					kind: SessionWorkspace.name,
					workspace: world.team,
					name: "Trip",
					input: {},
					by: BY,
				});
				await things.setArchived({ parent: world.team, workspace: away, archived: true });
				return `/w/${world.pi}/${active}?app=${CodingApp}`;
			},
		});
		const railModel = {
			root: page.team,
			state: { useSelected: () => false },
			linkOf: () => "#",
			press: () => {},
		} as unknown as RailModel;
		page.render(
			<aside data-coding-sidebar="" style={{ height: 400, display: "flex", flexDirection: "column" }}>
				<SpacesRailView model={railModel} />
				<div data-testid="sidebar-empty" style={{ flex: 1, minHeight: 80 }} />
			</aside>,
		);
		await page.loaded();

		// Clicking a tab stays in the session.
		await page.user.click(await page.screen.findByRole("button", { name: /^Away/ }));
		await page.screen.findByRole("button", { name: "Restore Trip" });
		assert.equal(page.moves.length, 0);

		// Clicking over empty space to dismiss an open context menu does not leave the session.
		await page.user.click(page.screen.getByText("Trip"), "right");
		await page.screen.findByRole("menu");
		await page.user.mouse.move(page.screen.getByTestId("sidebar-empty"));
		await page.user.mouse.down();
		await page.user.mouse.up();
		await waitFor(() => assert.equal(page.screen.queryByRole("menu"), null));
		assert.equal(page.moves.length, 0);

		// Clicking an Away card opens that session instead of leaving to Coding's start screen.
		await page.user.click(page.screen.getByRole("button", { name: /^Trip/ }));
		await waitFor(() => assert.equal(page.moves.length, 1));
		assert.notEqual(page.moves.at(0)?.to, homePath([], CodingApp));

		// Clicking empty space below the rail leaves the open session for Coding's start screen.
		await page.user.click(page.screen.getByTestId("sidebar-empty"));
		await waitFor(() => assert.equal(page.moves.length, 2));
		assert.equal(page.moves.at(1)?.to, homePath([], CodingApp));
		await page.loaded();

		// Once on the start screen, clicking empty sidebar space is a no-op.
		await page.user.click(page.screen.getByTestId("sidebar-empty"));
		assert.equal(page.moves.length, 2);
		await page.loaded();
	});

	it("leaves the open session on unhandled Escape, after menus, inputs, terminals, and Stop", async () => {
		const page = await componentPage({
			as: "owner",
			address: async (world, things) => {
				const active = await things.makeWorkspace({
					kind: SessionWorkspace.name,
					workspace: world.pi,
					name: "Active",
					input: {},
					by: BY,
				});
				const away = await things.makeWorkspace({
					kind: SessionWorkspace.name,
					workspace: world.team,
					name: "Trip",
					input: {},
					by: BY,
				});
				await things.setArchived({ parent: world.team, workspace: away, archived: true });
				return `/w/${world.pi}/${active}?app=${CodingApp}`;
			},
		});
		const railModel = {
			root: page.team,
			state: { useSelected: () => false },
			linkOf: () => "#",
			press: () => {},
		} as unknown as RailModel;
		let stopped = 0;
		function EscapeHarness() {
			const [busy, setBusy] = useState(true);
			const [composerEmpty, setComposerEmpty] = useState(false);
			const composerRef = useRef<HTMLDivElement>(null);
			useEffect(() => {
				const composer = composerRef.current;
				if (composer === null) return;
				const onKeyDown = (event: KeyboardEvent) => {
					if (event.key === "Escape" && busy && composerEmpty) {
						event.preventDefault();
						stopped += 1;
						setBusy(false);
					}
				};
				composer.addEventListener("keydown", onKeyDown);
				return () => composer.removeEventListener("keydown", onKeyDown);
			}, [busy, composerEmpty]);
			return (
				<div>
					<aside data-coding-sidebar="">
						<SpacesRailView model={railModel} />
					</aside>
					<input aria-label="Regular field" />
					<div data-terminal="">
						<textarea aria-label="Terminal input" data-terminal-input="" />
					</div>
					<div data-composer="" data-empty={composerEmpty ? "" : undefined} ref={composerRef}>
						<div contentEditable data-testid="composer-field" suppressContentEditableWarning />
					</div>
					<button onClick={() => setComposerEmpty(true)} type="button">
						Clear composer
					</button>
				</div>
			);
		}
		page.render(<EscapeHarness />);
		await page.loaded();

		// Escape closes an open context menu without leaving the session.
		await page.user.click(await page.screen.findByRole("button", { name: /^Away/ }));
		await page.screen.findByRole("button", { name: "Restore Trip" });
		await page.user.click(page.screen.getByText("Trip"), "right");
		await page.screen.findByRole("menu");
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.equal(page.screen.queryByRole("menu"), null));
		assert.equal(page.moves.length, 0);

		// Escape inside a regular input or terminal does not leave the session.
		await page.user.click(page.screen.getByLabelText("Regular field"));
		await page.user.keyboard("{Escape}");
		await page.user.click(page.screen.getByLabelText("Terminal input"));
		await page.user.keyboard("{Escape}");
		assert.equal(page.moves.length, 0);

		// Escape inside a non-empty composer does not leave the session.
		await page.user.click(page.screen.getByTestId("composer-field"));
		await page.user.keyboard("{Escape}");
		assert.equal(page.moves.length, 0);

		// Once empty, first Escape stops a busy run (defaultPrevented) without leaving; second Escape leaves.
		await page.user.click(page.screen.getByRole("button", { name: "Clear composer" }));
		await page.user.click(page.screen.getByTestId("composer-field"));
		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.equal(stopped, 1));
		assert.equal(page.moves.length, 0);

		await page.user.keyboard("{Escape}");
		await waitFor(() => assert.equal(page.moves.length, 1));
		assert.equal(page.moves.at(0)?.to, homePath([], CodingApp));
		await page.loaded();

		// Once on the Coding start screen, Escape is a no-op.
		await page.user.keyboard("{Escape}");
		assert.equal(page.moves.length, 1);
		await page.loaded();
	});
});

describe("SessionTabs Away behavior", () => {
	it("archives via Away marks, opens directly from Away without restoring, and wakes on new activity", async () => {
		const page = await componentPage({ as: "editor" });
		const session = await page.things.makeWorkspace({
			kind: SessionWorkspace.name,
			workspace: page.team,
			name: "Deep Dive",
			input: {},
			by: BY,
		});
		const initialTouch = 1_700_000_000_000 as EpochMs;
		await page.things.setFacts({ row: session, kind: SessionWorkspace.name, touchedAt: initialTouch });

		page.render(<Tabs root={page.team} />);
		await page.user.click(await page.screen.findByRole("button", { name: /^Inbox/ }));
		await page.screen.findByText("Deep Dive");

		// Archive from Inbox: moves to Away via marks while the workspace stays live.
		await page.user.click(await page.screen.findByRole("button", { name: "Archive Deep Dive" }));
		await waitFor(() => assert.equal(page.screen.queryByText("Deep Dive"), null));
		const wsRow = await page.things.workspace(session);
		assert.equal(wsRow?.archivedAt, 0, "workspace remains live so it can be opened directly");

		// Switch to Away and verify the card is a direct link to the session.
		await page.user.click(page.screen.getByRole("button", { name: /^Away/ }));
		const link = await page.screen.findByRole("link", { name: /Deep Dive/ });
		const href = link.getAttribute("href");
		assert.ok(href?.includes(session), "Away card links directly to the live session");
		const movesBefore = page.moves.length;
		await page.user.click(link);
		await waitFor(() => assert.equal(page.moves.length, movesBefore + 1));
		assert.equal(page.moves.at(-1)?.to, href);
		// Opening does not restore it out of Away.
		await page.loaded();
		assert.ok(page.screen.getByRole("link", { name: /Deep Dive/ }));

		// New activity advances touchedAt past AwayAt: session exits Away automatically back to Inbox.
		await page.things.setFacts({
			row: session,
			kind: SessionWorkspace.name,
			touchedAt: (initialTouch + 5_000) as EpochMs,
		});
		await waitFor(() => assert.equal(page.screen.queryByText("Deep Dive"), null));
		await page.user.click(page.screen.getByRole("button", { name: /^Inbox/ }));
		await page.screen.findByText("Deep Dive");
		await page.loaded();
	});

	it("restores a mark-away session back to Inbox", async () => {
		const page = await componentPage({ as: "editor" });
		await page.things.makeWorkspace({
			kind: SessionWorkspace.name,
			workspace: page.team,
			name: "Notes",
			input: {},
			by: BY,
		});
		page.render(<Tabs root={page.team} />);
		await page.user.click(await page.screen.findByRole("button", { name: /^Inbox/ }));
		await page.user.click(await page.screen.findByRole("button", { name: "Archive Notes" }));
		await waitFor(() => assert.equal(page.screen.queryByText("Notes"), null));

		await page.user.click(page.screen.getByRole("button", { name: /^Away/ }));
		await page.user.click(await page.screen.findByRole("button", { name: "Restore Notes" }));
		await waitFor(() => assert.equal(page.screen.queryByText("Notes"), null));

		await page.user.click(page.screen.getByRole("button", { name: /^Inbox/ }));
		await page.screen.findByText("Notes");
		await page.loaded();
	});

	it("converts a legacy natively archived session to mark-away on click and opens it", async () => {
		const page = await componentPage({ as: "editor" });
		const session = await page.things.makeWorkspace({
			kind: SessionWorkspace.name,
			workspace: page.team,
			name: "Legacy Chat",
			input: {},
			by: BY,
		});
		await page.things.setArchived({ parent: page.team, workspace: session, archived: true });

		page.render(<Tabs root={page.team} />);
		await page.user.click(await page.screen.findByRole("button", { name: /^Away/ }));
		const cardButton = await page.screen.findByRole("button", { name: /^Legacy Chat/ });
		const movesBefore = page.moves.length;

		await page.user.click(cardButton);
		await waitFor(() => assert.equal(page.moves.length, movesBefore + 1));
		assert.ok(page.moves.at(-1)?.to.includes(session), "navigates to the converted session");

		// Now live in the store, still sitting in Away as a direct link, and not in Inbox.
		const wsRow = await page.things.workspace(session);
		assert.equal(wsRow?.archivedAt, 0);
		await page.screen.findByRole("link", { name: /Legacy Chat/ });

		await page.user.click(page.screen.getByRole("button", { name: /^Inbox/ }));
		await page.loaded();
		assert.equal(page.screen.queryByText("Legacy Chat"), null);
	});
});
