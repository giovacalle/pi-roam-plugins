// The footer: how busy this machine is and how much of each plan is used, each opening its details. After the bar at
// the foot of Herdr's Pilot.

import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import {
	Popover,
	SettingsIcon,
	useAction,
	useHeld,
	useLinks,
	useMe,
	useNarrowViewport,
	usePopup,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { type MachineLoad, type ProviderUsage, Readings } from "./contract.ts";
import { creditLeft, gigabytes, type Level, levelOf, percent, shortWindows, span } from "./format.ts";
import { ActivityIcon, ProviderIcon } from "./icons.tsx";
import styles from "./status-bar.module.css";

const NO_READ = [] as const;
const INFO = ["info"] as const;

/** The providers in the footer, in order; `group` is the one of its plans the footer shows. */
const PROVIDERS: readonly { readonly id: string; readonly label: string; readonly group?: string }[] = [
	{ id: "claude-bridge", label: "Claude" },
	{ id: "openai-codex", label: "ChatGPT" },
	{ id: "antigravity", label: "Gemini", group: "Gemini Models" },
	{ id: "openrouter", label: "OpenRouter" },
];
/** A prepaid credit is marked low from this many dollars down. */
const LOW_CREDIT = 20;

const CPU_EVERY = 10_000;
const MACHINE_EVERY = 5_000;
const MACHINES_EVERY = 60_000;
const USAGE_EVERY = 60_000;

type Reader = ReturnType<typeof useReader>;

/** The server's readings; none for anyone but an owner, whom alone it answers. */
function useReader() {
	const me = useMe();
	const hold = useHeld(Readings, me?.kind === "person" && me.owner ? {} : undefined, NO_READ);
	return hold.kind === "ready" ? hold.held.plain : undefined;
}

type Reading<T> = { readonly value: T | undefined; readonly failed: boolean };

/** What `ask` answers, asked again every `every` ms while the page is in view. A failure keeps the last answer. */
function useReading<T>(
	reader: Reader,
	every: number,
	ask: (from: NonNullable<Reader>, ctx: Parameters<NonNullable<Reader>["cpu"]>[0]) => Promise<T>,
): Reading<T> {
	const action = useAction();
	const [reading, setReading] = useState<Reading<T>>({ value: undefined, failed: false });
	const read = useEffectEvent((from: NonNullable<Reader>) => action.overlap((ctx) => ask(from, ctx)));
	useEffect(() => {
		if (reader === undefined) return;
		let current = true;
		let busy = false;
		const tick = async () => {
			if (busy || document.hidden) return;
			busy = true;
			const answer = await read(reader);
			busy = false;
			if (!current) return;
			setReading((last) =>
				answer.kind === "done" ? { value: answer.value, failed: false } : { value: last.value, failed: true },
			);
		};
		void tick();
		const timer = setInterval(tick, every);
		document.addEventListener("visibilitychange", tick);
		return () => {
			current = false;
			clearInterval(timer);
			document.removeEventListener("visibilitychange", tick);
		};
	}, [reader, every]);
	return reading;
}

export function StatusBar() {
	const reader = useReader();
	const narrow = useNarrowViewport();
	if (reader === undefined || narrow) return null;
	return (
		<>
			<PiSettings />
			<footer className={styles.bar} data-roam-status-bar="">
				<Machines reader={reader} />
				<Usage reader={reader} />
			</footer>
		</>
	);
}

/** Under the sidebar and as wide, after Pilot's Updates button. Opens Pi's Settings, as the gear at the foot of Pi
 * Roam's own sidebar does (`layout` draws no such foot). */
function PiSettings() {
	const links = useLinks();
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const info = pi.kind === "ready" ? pi.held.data.info : undefined;
	if (info?.present !== true) return null;
	return (
		<div className={styles.settings}>
			<button
				className={styles.trigger}
				onClick={() => links.open({ kind: "workspace", workspace: info.workspace }, { kind: "settings" })}
				type="button"
			>
				<SettingsIcon />
				Settings
			</button>
		</div>
	);
}

function Details({
	label,
	align,
	trigger,
	children,
}: {
	readonly label: string;
	readonly align: "start" | "end";
	readonly trigger: ReactNode;
	readonly children: ReactNode;
}) {
	const popup = usePopup();
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger aria-label={label} className={styles.trigger} title={label}>
				{trigger}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align={align} side="top" sideOffset={6}>
					<Popover.Popup aria-label={label} className={styles.popup}>
						{children}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function Machines({ reader }: { readonly reader: Reader }) {
	const cpu = useReading(reader, CPU_EVERY, (from, ctx) => from.cpu(ctx));
	const list = useReading(reader, MACHINES_EVERY, (from, ctx) => from.machines(ctx));
	const names = list.value ?? ["local"];
	const shown = cpu.value === undefined ? "–" : `${Math.round(cpu.value)}%`;
	return (
		<Details
			align="start"
			label="Machines"
			trigger={
				<>
					<ActivityIcon />
					<span data-stale={cpu.failed ? "" : undefined}>{shown}</span>
				</>
			}
		>
			{names.map((name) => (
				<Machine key={name} name={name} reader={reader} />
			))}
		</Details>
	);
}

function Machine({ name, reader }: { readonly name: string; readonly reader: Reader }) {
	const { value, failed } = useReading(reader, MACHINE_EVERY, (from, ctx) => from.machine({ name }, ctx));
	const title = name === "local" ? (value?.host ?? "This device") : name;
	const state = failed ? "offline" : value === undefined ? "…" : `up ${span(value.uptimeSeconds * 1000)}`;
	return (
		<section className={styles.card}>
			<Heading failed={failed} state={state} title={title} />
			{value === undefined || failed ? null : <Load of={value} />}
		</section>
	);
}

function Load({ of }: { readonly of: MachineLoad }) {
	const memory = of.memoryTotal > 0 ? of.memoryUsed / of.memoryTotal : 0;
	return (
		<>
			<MeterRow label="CPU" part={of.cpu / 100} value={`${Math.round(of.cpu)}%`} />
			<MeterRow label="Mem" part={memory} value={`${gigabytes(of.memoryUsed)} / ${gigabytes(of.memoryTotal)} GB`} />
			<div className={styles.row}>
				<span className={styles.rowLabel}>Load</span>
				<span className={styles.rowNote}>{of.load}</span>
				<span className={styles.rowNote}>{of.cores} cores</span>
			</div>
		</>
	);
}

function Usage({ reader }: { readonly reader: Reader }) {
	const { value, failed } = useReading(reader, USAGE_EVERY, (from, ctx) => from.usage(ctx));
	const known = PROVIDERS.flatMap((provider) => {
		const usage = value?.find((row) => row.id === provider.id);
		return usage === undefined ? [] : [{ ...provider, usage }];
	});
	if (known.length === 0) return failed ? <span className={styles.missing}>Plan usage unavailable</span> : null;
	return (
		<Details
			align="end"
			label="Plan usage"
			trigger={known.map(({ id, label, group, usage }) => (
				<Glance
					group={group}
					id={id}
					key={id}
					label={label}
					stale={failed || usage.error !== undefined}
					usage={usage}
				/>
			))}
		>
			{known.map(({ id, label, usage }) => (
				<Plan failed={failed} key={id} label={label} usage={usage} />
			))}
		</Details>
	);
}

/** One provider in the footer: its mark, a thin meter per window, and their numbers (five hours, then the week). */
function Glance({
	id,
	label,
	group,
	usage,
	stale,
}: {
	readonly id: string;
	readonly label: string;
	readonly group: string | undefined;
	readonly usage: ProviderUsage;
	readonly stale: boolean;
}) {
	const windows = shortWindows(usage.windows, group);
	const credit = creditLeft(usage);
	const dollars = Number(credit?.match(/\$\s*([\d.,]+)/)?.[1]?.replaceAll(",", "") ?? Number.NaN);
	const high = dollars <= LOW_CREDIT || windows.some((window) => levelOf(window.used) === "high");
	return (
		<span className={styles.glance} data-stale={stale ? "" : undefined}>
			<ProviderIcon provider={id} />
			<span className={styles.hidden}>{label}</span>
			{windows.length === 0 ? null : (
				<span aria-hidden="true" className={styles.meters}>
					{windows.map((window) => (
						<Meter key={window.name} part={window.used} />
					))}
				</span>
			)}
			<span>{windows.length > 0 ? windows.map(percent).join("/") : (credit ?? "–")}</span>
			{high ? <span className={styles.high}>!</span> : null}
		</span>
	);
}

function Plan({
	label,
	usage,
	failed,
}: {
	readonly label: string;
	readonly usage: ProviderUsage;
	readonly failed: boolean;
}) {
	const now = Date.now();
	const stale = failed || usage.error !== undefined;
	const age = usage.at === undefined ? "unavailable" : `${span(now - usage.at)} ago`;
	return (
		<section className={styles.card}>
			<Heading failed={stale} state={stale && usage.at !== undefined ? `stale, ${age}` : age} title={label} />
			{usage.windows.map((window, index) => (
				<div key={`${window.group ?? ""}/${window.name}`}>
					{window.group !== undefined && window.group !== usage.windows[index - 1]?.group ? (
						<div className={styles.group}>{window.group}</div>
					) : null}
					<MeterRow
						label={window.name}
						note={window.resetsAt !== undefined && window.resetsAt > now ? span(window.resetsAt - now) : ""}
						part={window.used}
						value={percent(window)}
					/>
				</div>
			))}
			{usage.note === undefined ? null : <div className={styles.rowNote}>{usage.note}</div>}
			{usage.error === undefined ? null : <div className={styles.error}>{usage.error}</div>}
		</section>
	);
}

function Heading({
	title,
	state,
	failed,
}: {
	readonly title: string;
	readonly state: string;
	readonly failed: boolean;
}) {
	return (
		<div className={styles.heading}>
			<strong>{title}</strong>
			<span className={failed ? styles.error : styles.rowNote}>{state}</span>
		</div>
	);
}

/** A labelled meter; `note` is when it resets. */
function MeterRow({
	label,
	part,
	value,
	note,
}: {
	readonly label: string;
	readonly part: number;
	readonly value: string;
	readonly note?: string;
}) {
	return (
		<div className={styles.row}>
			<span className={styles.rowLabel}>{label}</span>
			<Meter part={part} />
			<span className={styles.rowValue}>{value}</span>
			{note === undefined ? null : <span className={styles.reset}>{note}</span>}
		</div>
	);
}

function Meter({ part }: { readonly part: number }) {
	const level: Level = levelOf(part);
	// A sliver stays visible for any use at all.
	const shown = part > 0 ? Math.min(100, Math.max(4, 100 * part)) : 0;
	return (
		<span className={styles.meter} data-level={level}>
			<span style={{ inlineSize: `${shown}%` }} />
		</span>
	);
}
