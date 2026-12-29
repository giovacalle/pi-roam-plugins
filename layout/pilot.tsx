// Variant A ("pilot chrome"): replaces `TitleBarView` and `PaneLayout` with a compact top chrome bar (Pi mark,
// current place/session breadcrumb, live machine chip, user menu) and a tighter pane grid with a 30px tab strip,
// while preserving Pi Roam's built-in Elanor look for the rest of the page.

import { Layout } from "@earendil-works/elanor-react";
import { HomeApp } from "@earendil-works/pi-roam/v1/home";
import { homePath, PiMark, useLinkHref } from "@earendil-works/pi-roam/v1/web";
import type { TitleBarViewProps } from "@earendil-works/pi-roam/v1/web/chrome";
import type { PaneLayoutProps } from "@earendil-works/pi-roam/v1/web/layout";
import { Fragment, useLayoutEffect } from "react";
import { MachineChip, useActiveLocation } from "./chrome-context.tsx";
import { CustomPaneGrid } from "./pane-grid.tsx";
import styles from "./pilot.module.css";

/** Sets `data-roam-layout="pilot"` on `<html>` while Variant A is active. */
export function PilotThemeHold() {
	useLayoutEffect(() => {
		document.documentElement.dataset.roamLayout = "pilot";
		return () => {
			if (document.documentElement.dataset.roamLayout === "pilot") {
				delete document.documentElement.dataset.roamLayout;
			}
		};
	}, []);
	return null;
}

/** Compact top chrome bar: Pi Roam mark -> Home, place/session breadcrumb, machine chip, plugins, connection, account. */
export function PilotTitleBar({ form, items, plugins, connection, account }: TitleBarViewProps) {
	const href = useLinkHref();
	const active = useActiveLocation();
	return (
		<Layout.Header data-roam-pilot-bar="" data-title-bar="" data-top-bar={form}>
			<div className={styles.bar}>
				<a aria-label="Home" className={styles.brand} data-title-bar-home="" href={href(homePath([], HomeApp))}>
					<PiMark size={16} />
					<span>Pi Roam</span>
					<span className={styles.badge}>Pilot</span>
				</a>
				<span aria-hidden="true" className={styles.sep} />
				{items.length > 0 ? (
					<div className={styles.items}>
						{items.map((item, idx) => (
							<Fragment key={item.id ?? `item-${idx}`}>{item.node}</Fragment>
						))}
					</div>
				) : null}
				<div className={styles.crumb} data-roam-crumb="">
					<span className={styles.crumbParent}>{active.parentLabel ?? active.appLabel}</span>
					<span aria-hidden="true" className={styles.crumbSlash}>
						/
					</span>
					<span className={styles.crumbCurrent} title={active.currentLabel}>
						{active.currentLabel}
					</span>
				</div>
				<div className={styles.end}>
					<MachineChip
						className={styles.machineChip}
						folderClassName={styles.machineFolder}
						session={active.session}
						workspace={active.workspace}
					/>
					{plugins}
					{connection}
					{account}
				</div>
			</div>
		</Layout.Header>
	);
}

/** Tighter pane grid with 30px tab strip, crisp active underline, working splits, and "+" view menu. */
export function PilotPaneLayout(props: PaneLayoutProps) {
	return <CustomPaneGrid classes={styles} props={props} variant="pilot" />;
}
