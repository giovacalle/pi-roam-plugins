// The Antigravity model provider on a session's worker: its kind harness and request code.

import { pluginFile } from "@earendil-works/chord/plugins";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { registerSessionResourceCleanup, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { HeldThings, SessionSettings, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { ProviderKind } from "./contract.ts";
import { setSupervisorScript } from "./core/acp/process.ts";
import { setBundledRuntimeManifestPath } from "./core/acp/runtime-manifest.ts";
import { antigravityPlugin } from "./plugin.ts";
import { createWorkerProvider } from "./worker/provider.ts";

const CODING_TOOLS = new Set(["read", "write", "edit", "bash"]);

export default defineFacet((host, self) => {
	setSupervisorScript(pluginFile("supervisor.mjs"));
	setBundledRuntimeManifestPath(pluginFile("runtime-manifest.json"));

	thingHarness(self, ProviderKind);

	contribute(host, antigravityPlugin.id("requests"), (part) => {
		const runtime = part.registry(WorkerRuntime).value;
		const settings = part.registry(SessionSettings);
		const held = part.registry(HeldThings);

		const thisDevice = (machine: string) =>
			[...(held.value?.things.values() ?? [])].some((things) =>
				things.some((one) => one.thing === machine && one.kind === ThisDevice.name && one.granted.has("work")),
			);
		const known = () => (settings.value?.known === true ? settings.value : undefined);
		type Conversation = NonNullable<ReturnType<typeof known>>["main"];
		const locationOf = (conversation: Conversation) => {
			const own = known()?.conversations.get(conversation)?.location;
			return own === undefined ? (known()?.location ?? null) : own;
		};
		const here = (location: ReturnType<typeof locationOf>) =>
			location !== null && thisDevice(location.machine) ? location.folder : undefined;
		const cwd = () => {
			const main = known()?.main;
			return (main === undefined ? undefined : here(locationOf(main))) ?? runtime.dir;
		};

		let unregisterCleanup: (() => void) | undefined;
		const requests = part.open(
			async () => {
				const bundle = createWorkerProvider({
					resolveCwd: () => cwd(),
					isBuiltinTool: (name) => CODING_TOOLS.has(name),
				});
				unregisterCleanup = registerSessionResourceCleanup((sessionId) => {
					if (sessionId) void bundle.closeSession(sessionId);
				});
				return bundle;
			},
			async (opened) => {
				unregisterCleanup?.();
				unregisterCleanup = undefined;
				await opened.close();
			},
		);

		part.contribute(ModelProviderCode, [
			{
				kind: ProviderKind.name,
				load: async () => requests.value.provider,
			},
		]);
	});
});
