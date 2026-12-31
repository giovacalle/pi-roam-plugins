// The Antigravity model provider on the page: sign-in make step, status line, and settings (models, runtime, settings, quota).

import { Text } from "@earendil-works/elanor-react";
import { defineFacet, type InputOf, NO_TIME, Translations } from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	ActionRow,
	AutoAwesomeIcon,
	DownloadIcon,
	ErrorLine,
	InputRow,
	type MakeProps,
	RefreshIcon,
	RowHeading,
	RowList,
	SwitchRow,
	TextRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { ModelsRefreshedRow, ModelsRow, PromptCacheSettings } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useState } from "react";
import { ProviderKind, type RuntimeStatus } from "./contract.ts";
import { MAX_CONTEXT_WINDOW, MAX_OUTPUT_TOKENS } from "./core/models.ts";
import { messages } from "./messages.ts";

const FLOW = flowOf(ProviderKind);
const MIN_CONTEXT_WINDOW = MAX_OUTPUT_TOKENS + 1;

const STATUS_READ = ["info", "runtime"] as const;
const SETTINGS_READ = ["info", "models", "modelsRefreshedAt", "runtime", "quota", "settings", "promptCache"] as const;

export default defineFacet((_host, self) => {
	thingPage(self, ProviderKind, {
		title: messages.message("providerTitle"),
		icon: AutoAwesomeIcon,
		views: [],
		configuration: true,
		make: { component: Make },
		status: { component: Status, read: STATUS_READ },
		settings: { component: Settings, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
});

function Make({ onState, blocked }: MakeProps<InputOf<typeof ProviderKind>>) {
	const { t } = useMessages(messages);
	const [done, setDone] = useState<AttemptId | undefined>(undefined);
	useMakeState(
		onState,
		() =>
			done === undefined
				? { kind: "missing", line: t("finishSignIn") }
				: { kind: "ready", input: { attempt: done } },
		[done, t],
	);
	return (
		<div data-antigravity-make={blocked ? "blocked" : ""} inert={blocked}>
			<SignInResume value="started-here">
				<SignInForm
					flow={FLOW}
					name="Antigravity"
					onDone={setDone}
					onUndone={() => setDone(undefined)}
					press="choices"
				/>
			</SignInResume>
		</div>
	);
}

function runtimeStateKey(state: RuntimeStatus["state"]) {
	switch (state) {
		case "checking":
			return "runtimeChecking" as const;
		case "ready":
			return "runtimeReady" as const;
		case "missing":
			return "runtimeMissing" as const;
		case "updating":
			return "runtimeUpdating" as const;
		case "failed":
			return "runtimeFailed" as const;
	}
}

function remainingPercent(fraction: number): number {
	const clamped = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
	return Math.round(clamped * 100);
}

function Status({ held }: ThingSettingsProps<typeof ProviderKind, typeof STATUS_READ>) {
	const { t } = useMessages(messages);
	const { info, runtime } = held.data;
	const authText =
		info.status === "signInAgain"
			? t("signInNeeded")
			: t("signedInHow", t(info.method === "oauth" ? "methodSubscription" : "methodApiKey"));
	const runtimeText = t(runtimeStateKey(runtime.state));
	return (
		<Text data-antigravity-status={`${info.status}:${runtime.state}`}>{t("statusLine", authText, runtimeText)}</Text>
	);
}

function Settings({ thing, held, readOnly }: ThingSettingsProps<typeof ProviderKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const { info, models, modelsRefreshedAt, runtime, quota, settings, promptCache } = held.data;
	const manage = readOnly ? undefined : held.can.manage;
	const operate = readOnly ? undefined : held.can.operate;

	const refreshModelsAction = useAction(manage);
	const signInAction = useAction(manage);
	// Apart, so a running check does not disable an update and the other way round.
	const checkRuntimeAction = useAction(operate);
	const updateRuntimeAction = useAction(operate);
	const settingsAction = useAction(operate);
	const quotaAction = useAction(operate);

	const [contextWindowDraft, setContextWindowDraft] = useState(String(settings.contextWindow));
	const [contextWindowError, setContextWindowError] = useState<string | undefined>(undefined);

	useEffect(() => {
		setContextWindowDraft(String(settings.contextWindow));
		setContextWindowError(undefined);
	}, [settings.contextWindow]);

	const refreshModels = manage?.refreshModels;
	const signInAgain = manage?.signInAgain;
	const checkRuntime = operate?.checkRuntime;
	const updateRuntime = operate?.updateRuntime;
	const updateSettings = operate?.updateSettings;
	const refreshQuota = operate?.refreshQuota;

	const submitContextWindow = () => {
		if (!updateSettings) return;
		const parsed = Number(contextWindowDraft.trim());
		if (!Number.isInteger(parsed) || parsed < MIN_CONTEXT_WINDOW || parsed > MAX_CONTEXT_WINDOW) {
			setContextWindowError(t("contextWindowInvalid", MIN_CONTEXT_WINDOW, MAX_CONTEXT_WINDOW));
			return;
		}
		setContextWindowError(undefined);
		if (parsed === settings.contextWindow) return;
		void settingsAction.run((ctx) => updateSettings({ contextWindow: parsed }, ctx));
	};

	const resetDescription = (resetTime: string | undefined): string | undefined => {
		if (!resetTime) return undefined;
		const parsed = Date.parse(resetTime);
		if (Number.isNaN(parsed)) return t("quotaResetsRaw", resetTime);
		return t("quotaResetsAt", parsed);
	};

	return (
		<div data-antigravity-settings="">
			<RowList>
				<ModelsRow models={models.rows} providerName={info.providerName} />
				<ModelsRefreshedRow
					refreshedAt={modelsRefreshedAt}
					refresh={
						refreshModels === undefined
							? undefined
							: {
									run: () => void refreshModelsAction.run((ctx) => refreshModels({}, ctx)),
									pending: refreshModelsAction.pending,
								}
					}
				/>
			</RowList>
			<ErrorLine text={refreshModelsAction.error} />

			{signInAgain === undefined ? null : (
				<div data-antigravity-sign-in-again="">
					<SignInForm
						flow={FLOW}
						Icon={RefreshIcon}
						label={t("signInAgain")}
						name={info.providerName}
						onDone={(attempt) => void signInAction.run((ctx) => signInAgain({ attempt }, ctx))}
						press="row"
					/>
					<ErrorLine text={signInAction.error} />
				</div>
			)}

			<PromptCacheSettings promptCache={promptCache} provider={thing} set={manage?.setPromptCache} />

			<RowHeading>{t("runtimeHeading")}</RowHeading>
			<RowList data={{ "data-antigravity-runtime": runtime.state }}>
				<ValueRow label={t("runtimeStatusLabel")} value={t(runtimeStateKey(runtime.state))} />
				{runtime.version === "" ? null : <ValueRow label={t("runtimeVersionLabel")} value={runtime.version} />}
				{runtime.updateAvailable ? (
					<ValueRow label={t("runtimeUpdateAvailableLabel")} value={t("runtimeUpdateAvailable")} />
				) : null}
				{runtime.checkedAt === NO_TIME ? null : (
					<ValueRow label={t("runtimeCheckedLabel")} value={t("checkedAt", runtime.checkedAt)} />
				)}
				{runtime.detail === "" ? null : (
					<TextRow data={{ "data-antigravity-runtime-detail": "" }} empty="" text={runtime.detail} whole />
				)}
				{checkRuntime === undefined ? null : (
					<ActionRow
						data={{ "data-antigravity-check-runtime": "" }}
						disabled={checkRuntimeAction.pending || runtime.state === "updating"}
						Icon={RefreshIcon}
						label={t("checkRuntime")}
						onChoose={() => void checkRuntimeAction.run((ctx) => checkRuntime({}, ctx))}
					/>
				)}
				{updateRuntime === undefined ? null : (
					<ActionRow
						data={{ "data-antigravity-update-runtime": "" }}
						disabled={updateRuntimeAction.pending || runtime.state === "updating"}
						Icon={DownloadIcon}
						label={t("updateRuntime")}
						onChoose={() => void updateRuntimeAction.run((ctx) => updateRuntime({}, ctx))}
					/>
				)}
			</RowList>
			<ErrorLine text={checkRuntimeAction.error} />
			<ErrorLine text={updateRuntimeAction.error} />

			<RowHeading>{t("settingsHeading")}</RowHeading>
			<RowList data={{ "data-antigravity-settings-rows": "" }}>
				<ValueRow label={t("permissionsLabel")} value={settings.permissions} />
				<SwitchRow
					checked={settings.sharedProcess}
					data={{ "data-antigravity-shared-process": "" }}
					description={t("sharedProcessDescription")}
					disabled={settingsAction.pending}
					label={t("sharedProcessLabel")}
					onChange={
						updateSettings === undefined
							? undefined
							: (checked) => void settingsAction.run((ctx) => updateSettings({ sharedProcess: checked }, ctx))
					}
				/>
				<ValueRow label={t("maxSessionsLabel")} value={String(settings.maxSessionsPerProcess)} />
				{updateSettings === undefined ? (
					<ValueRow label={t("contextWindowLabel")} value={String(settings.contextWindow)} />
				) : (
					<InputRow
						data={{ "data-antigravity-context-window": "" }}
						description={t("contextWindowDescription", MIN_CONTEXT_WINDOW, MAX_CONTEXT_WINDOW)}
						label={t("contextWindowLabel")}
						onChange={(value) => {
							setContextWindowDraft(value);
							setContextWindowError(undefined);
						}}
						onSubmit={submitContextWindow}
						value={contextWindowDraft}
					/>
				)}
			</RowList>
			<ErrorLine text={contextWindowError ?? settingsAction.error} />

			<RowHeading>{t("quotaHeading")}</RowHeading>
			<RowList data={{ "data-antigravity-quota": quota.state }}>
				{quota.state === "loading" ? <ValueRow label={t("quotaStatusLabel")} value={t("quotaLoading")} /> : null}
				{quota.snapshot !== null ? (
					quota.snapshot.groups.flatMap((group) =>
						group.buckets.map((bucket) => (
							<ValueRow
								data={{ "data-antigravity-quota-bucket": `${group.displayName}:${bucket.window}` }}
								description={resetDescription(bucket.resetTime)}
								key={`${group.displayName}:${bucket.window}`}
								label={t("quotaBucketLabel", group.displayName, bucket.window)}
								value={t("quotaRemaining", remainingPercent(bucket.remainingFraction))}
							/>
						)),
					)
				) : quota.state === "idle" ? (
					<TextRow empty={t("quotaNotLoaded")} text="" />
				) : null}
				{quota.state === "error" && quota.error !== "" ? (
					<TextRow data={{ "data-antigravity-quota-error": "" }} empty="" text={quota.error} whole />
				) : null}
				{quota.at === NO_TIME ? null : (
					<ValueRow label={t("quotaRefreshedLabel")} value={t("refreshedAt", quota.at)} />
				)}
				{refreshQuota === undefined ? null : (
					<ActionRow
						data={{ "data-antigravity-refresh-quota": "" }}
						disabled={quotaAction.pending || quota.state === "loading"}
						Icon={RefreshIcon}
						label={t("refreshQuota")}
						onChoose={() => void quotaAction.run((ctx) => refreshQuota({ force: true }, ctx))}
					/>
				)}
			</RowList>
			<ErrorLine text={quotaAction.error} />
		</div>
	);
}
