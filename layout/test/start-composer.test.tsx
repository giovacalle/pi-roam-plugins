// Starting a new chat from SpacesStartComposer: stays on the start screen so the session runs in the background,
// empties the composer and blurs focus out of it (while still honoring an explicit `onStarted` callback and without
// stealing focus if the person moved elsewhere while the session was being created).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT, type SessionId, Workspace } from "@earendil-works/pi-roam/v1";
import { CredentialSignIn, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { waitFor } from "@testing-library/dom";
import { SpacesStartComposer } from "../start-composer.tsx";

const Anthropic = builtInKindOf("anthropic")!;

async function addAnthropicProvider(page: ComponentPage) {
	const attempt = await page.host.root(async (ctx) => {
		const signIn = await ctx.get(CredentialSignIn, {});
		const id = await signIn.start({ flow: flowOf(Anthropic), method: "api_key" }, ctx);
		await waitFor(() => {
			const current = signIn.attempt.value;
			assert.ok(
				current !== null && current.attempt === id && current.status === "working" && current.prompt !== null,
			);
		});
		const current = signIn.attempt.value;
		assert.ok(current !== null && current.status === "working" && current.prompt !== null);
		await signIn.answer({ prompt: current.prompt.prompt, value: "sk-ant-test" }, ctx);
		await waitFor(() => {
			const done = signIn.attempt.value;
			assert.ok(done !== null && done.attempt === id && done.status === "done");
		});
		return id;
	}, BACKGROUND_CONTEXT);
	await page.things.make({
		kind: Anthropic.name,
		workspace: page.team,
		name: "Anthropic",
		input: { attempt },
		by: { kind: "person", person: page.person },
	});
}

async function startPage(onStarted?: (session: SessionId) => void, withOutside = false) {
	const page = await componentPage({ as: "editor" });
	await addAnthropicProvider(page);
	page.render(
		<>
			{withOutside ? <button type="button">Outside target</button> : null}
			<SpacesStartComposer onStarted={onStarted} place={page.team} />
		</>,
	);
	await page.loaded();
	const prompt = await page.screen.findByRole("textbox", { name: "Message" });
	const root = document.querySelector(`[data-coding-start-composer="${page.team}"]`);
	assert.ok(root instanceof HTMLElement, "start composer root renders");
	const movesBefore = page.moves.length;
	const newMoves = () => page.moves.slice(movesBefore);
	const createdCount = () =>
		page.calls.log.filter((call) => call.contract === Workspace.name && call.method === "makeWorkspace").length;
	return { page, prompt, root, newMoves, createdCount };
}

describe("SpacesStartComposer background start", () => {
	it("creates the session in the background, stays on the start screen, and blurs on click send", async () => {
		const { page, prompt, root, newMoves, createdCount } = await startPage();
		await page.user.type(prompt, "Build it in the background");
		assert.equal(root.contains(document.activeElement), true, "focus starts inside the start composer");

		await page.user.click(page.screen.getByRole("button", { name: "Send" }));

		await waitFor(() => assert.equal(createdCount(), 1));
		await waitFor(
			() => {
				assert.equal(root.contains(document.activeElement), false, "focus leaves the start composer after sending");
			},
			{ timeout: 2000 },
		);
		assert.deepEqual(newMoves(), [], "stays on the start screen without opening the new session");
		assert.equal(prompt.textContent?.trim(), "", "composer is cleared");
		await page.loaded();
	});

	it("blurs focus out of the composer when sent with Enter", async () => {
		const { page, prompt, root, newMoves, createdCount } = await startPage();
		await page.user.type(prompt, "Run via keyboard");
		assert.equal(root.contains(document.activeElement), true);

		await page.user.keyboard("{Enter}");

		await waitFor(() => assert.equal(createdCount(), 1));
		await waitFor(
			() => {
				assert.equal(root.contains(document.activeElement), false, "focus leaves the start composer after Enter");
			},
			{ timeout: 2000 },
		);
		assert.deepEqual(newMoves(), []);
		assert.equal(prompt.textContent?.trim(), "");
		await page.loaded();
	});

	it("does not blur focus that moved outside the start composer while creating the session", async () => {
		const { page, prompt, newMoves, createdCount } = await startPage(undefined, true);
		await page.user.type(prompt, "Slow creation");
		const creation = page.calls.hold(Workspace, "makeWorkspace");
		await page.user.click(page.screen.getByRole("button", { name: "Send" }));
		await creation.made;

		const outside = page.screen.getByRole("button", { name: "Outside target" });
		await page.user.click(outside);
		assert.equal(document.activeElement, outside);

		creation.release();
		await waitFor(() => assert.equal(createdCount(), 1));
		await page.loaded();
		assert.equal(document.activeElement, outside, "keeps focus on the outside control");
		assert.deepEqual(newMoves(), []);
	});

	it("still calls onStarted when a caller passes it", async () => {
		const started: SessionId[] = [];
		const { page, prompt, newMoves } = await startPage((session) => started.push(session));
		await page.user.type(prompt, "Custom host");
		await page.user.click(page.screen.getByRole("button", { name: "Send" }));

		await waitFor(() => assert.equal(started.length, 1));
		assert.deepEqual(newMoves(), []);
		await page.loaded();
	});
});
