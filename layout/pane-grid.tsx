// Shared custom `PaneLayout` implementation supporting both the compact "pilot" look (Variant A) and the framed
// "spaces" desktop shell look (Variant B). Preserves split grids, resizable dividers, tab switching, closing,
// `groupEnd` ("+" menu for Terminals/Files/Changes/Info), `keepMounted`, `PaneShown`, and focus-on-press.

import { CloseIcon, useNarrowViewport } from "@earendil-works/pi-roam/v1/web";
import {
	applyPaneEdit,
	type Pane,
	type PaneGroup,
	type PaneGroupId,
	type PaneId,
	type PaneLayoutProps,
	type PaneNode,
	PaneShown,
	type PaneSplit,
	PaneTabMenu,
	zoomedGroup,
} from "@earendil-works/pi-roam/v1/web/layout";
import { Fragment, type PointerEvent as ReactPointerEvent, useId, useMemo, useRef, useState } from "react";

export type PaneGridClasses = Readonly<Record<string, string>>;

type ResizeDraft = {
	readonly direction: PaneSplit["direction"];
	readonly first: PaneGroupId;
	readonly second: PaneGroupId;
	readonly share: number;
};

const CONTROL_SELECTOR = "a, button, input, select, textarea, [role='button'], [role='menuitem'], [role='tab']";

/** Custom `PaneLayout` replacement parameterized by CSS module classes. */
export function CustomPaneGrid({
	props,
	classes,
	variant,
}: {
	readonly props: PaneLayoutProps;
	readonly classes: PaneGridClasses;
	readonly variant: "pilot" | "spaces";
}) {
	const layoutId = useId();
	const narrow = useNarrowViewport();
	const [draft, setDraft] = useState<ResizeDraft | undefined>(undefined);
	const paneMap = useMemo(() => new Map(props.panes.map((pane) => [pane.pane, pane])), [props.panes]);
	const shownTree = useMemo(
		() => (draft === undefined ? props.tree : applyPaneEdit(props.tree, { kind: "resize", ...draft })),
		[props.tree, draft],
	);
	const zoomed = zoomedGroup(shownTree);
	const rootNode: PaneNode = zoomed ?? shownTree;

	if (narrow) {
		const active = props.panes.find((pane) => pane.pane === props.focused) ?? props.panes[0];
		const firstGroup = firstGroupId(props.tree);
		return (
			<div className={classes.root} data-pane-layout={layoutId} data-roam-panes={variant}>
				<div className={`${classes.group} ${classes.groupFocused}`}>
					<div className={classes.tabStrip} data-pane-tabs="">
						<div className={classes.tabList} role="tablist">
							{props.panes.map((pane) => {
								const isActive = pane.pane === active?.pane;
								return (
									<span
										className={`${classes.tab} ${isActive ? classes.tabActive : ""}`}
										data-pane-tab={pane.pane}
										key={pane.pane}
									>
										<button
											aria-selected={isActive}
											className={classes.tabButton}
											onClick={() => {
												props.onChange({ kind: "activate", pane: pane.pane });
												props.onFocus(pane.pane, { by: "tab" });
											}}
											role="tab"
											type="button"
										>
											{pane.icon ? (
												<span aria-hidden="true" className={classes.tabIcon}>
													<pane.icon />
												</span>
											) : null}
											<span className={classes.tabTitle}>{pane.title}</span>
										</button>
										{pane.closable ? (
											<button
												aria-label={`Close ${pane.title}`}
												className={classes.tabClose}
												onClick={() => props.onClose([pane.pane])}
												type="button"
											>
												<CloseIcon />
											</button>
										) : null}
									</span>
								);
							})}
						</div>
						<div className={classes.tabActions}>
							{firstGroup && props.groupEnd ? (
								<span className={classes.tabEnd} data-pane-group-end="">
									{props.groupEnd(firstGroup)}
								</span>
							) : null}
							{active ? (
								<PaneTabMenu
									onClose={props.onClose}
									onShow={(pane) => {
										props.onChange({ kind: "activate", pane });
										props.onFocus(pane, { by: "tab" });
									}}
									shown={active.pane}
									tabs={props.panes}
								/>
							) : null}
						</div>
					</div>
					<div className={classes.paneBody} data-pane-body="">
						{active?.header ? <div className={classes.paneHeader}>{active.header}</div> : null}
						{props.panes.map((pane) => {
							const isActive = pane.pane === active?.pane;
							if (!isActive && !pane.keepMounted) return null;
							return (
								<div
									className={`${classes.panePanel} ${isActive ? "" : classes.paneHidden}`}
									hidden={!isActive}
									key={pane.pane}
								>
									<PaneShown value={isActive}>{pane.content}</PaneShown>
								</div>
							);
						})}
					</div>
				</div>
			</div>
		);
	}

	return (
		<div className={classes.root} data-pane-layout={layoutId} data-roam-panes={variant}>
			<NodeView classes={classes} node={rootNode} onResizeDraft={setDraft} panes={paneMap} props={props} />
		</div>
	);
}

function NodeView({
	node,
	panes,
	props,
	classes,
	onResizeDraft,
}: {
	readonly node: PaneNode;
	readonly panes: ReadonlyMap<PaneId, Pane>;
	readonly props: PaneLayoutProps;
	readonly classes: PaneGridClasses;
	readonly onResizeDraft: (draft: ResizeDraft | undefined) => void;
}) {
	if (node.kind === "group") {
		return <GroupView classes={classes} group={node} panes={panes} props={props} />;
	}
	return <SplitView classes={classes} onResizeDraft={onResizeDraft} panes={panes} props={props} split={node} />;
}

function SplitView({
	split,
	panes,
	props,
	classes,
	onResizeDraft,
}: {
	readonly split: PaneSplit;
	readonly panes: ReadonlyMap<PaneId, Pane>;
	readonly props: PaneLayoutProps;
	readonly classes: PaneGridClasses;
	readonly onResizeDraft: (draft: ResizeDraft | undefined) => void;
}) {
	const containerRef = useRef<HTMLDivElement>(null);
	const visible = split.children
		.map((child, index) => ({ child, size: split.sizes[index] ?? 1 }))
		.filter(({ child }) => hasVisiblePane(child, panes));

	if (visible.length === 0) return null;
	if (visible.length === 1) {
		return (
			<NodeView
				classes={classes}
				node={visible[0]!.child}
				onResizeDraft={onResizeDraft}
				panes={panes}
				props={props}
			/>
		);
	}

	const total = visible.reduce((sum, entry) => sum + entry.size, 0) || 1;
	const isRow = split.direction === "row";

	const startResize = (index: number, event: ReactPointerEvent<HTMLElement>) => {
		if (event.button !== 0) return;
		const container = containerRef.current;
		if (container === null) return;
		const firstEntry = visible[index];
		const secondEntry = visible[index + 1];
		if (!firstEntry || !secondEntry) return;
		const firstId = lastGroupId(firstEntry.child);
		const secondId = firstGroupId(secondEntry.child);
		if (!firstId || !secondId) return;

		event.preventDefault();
		const rect = container.getBoundingClientRect();
		const totalPx = isRow ? rect.width : rect.height;
		if (totalPx <= 0) return;
		const pairShare = (firstEntry.size + secondEntry.size) / total;
		const pairPx = totalPx * pairShare;
		const startPos = isRow ? event.clientX : event.clientY;
		const initialShare = firstEntry.size / (firstEntry.size + secondEntry.size);
		let latestShare = initialShare;

		const onMove = (move: PointerEvent) => {
			const delta = (isRow ? move.clientX : move.clientY) - startPos;
			latestShare = Math.min(0.9, Math.max(0.1, initialShare + delta / pairPx));
			onResizeDraft({ direction: split.direction, first: firstId, second: secondId, share: latestShare });
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			onResizeDraft(undefined);
			props.onChange({
				kind: "resize",
				direction: split.direction,
				first: firstId,
				second: secondId,
				share: latestShare,
			});
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	return (
		<div className={isRow ? classes.splitRow : classes.splitCol} ref={containerRef}>
			{visible.map((entry, index) => (
				<Fragment key={nodeKey(entry.child, index)}>
					<div className={classes.child} style={{ flexGrow: entry.size / total, flexBasis: 0 }}>
						<NodeView
							classes={classes}
							node={entry.child}
							onResizeDraft={onResizeDraft}
							panes={panes}
							props={props}
						/>
					</div>
					{index < visible.length - 1 ? (
						<hr
							aria-orientation={isRow ? "vertical" : "horizontal"}
							className={isRow ? classes.dividerRow : classes.dividerCol}
							onPointerDown={(event) => startResize(index, event)}
						/>
					) : null}
				</Fragment>
			))}
		</div>
	);
}

function GroupView({
	group,
	panes,
	props,
	classes,
}: {
	readonly group: PaneGroup;
	readonly panes: ReadonlyMap<PaneId, Pane>;
	readonly props: PaneLayoutProps;
	readonly classes: PaneGridClasses;
}) {
	const groupPanes = group.tabs.flatMap((id) => {
		const found = panes.get(id);
		return found ? [found] : [];
	});
	if (groupPanes.length === 0) return null;

	const activePane = (group.active !== null ? panes.get(group.active) : undefined) ?? groupPanes[0]!;
	const isFocused = props.focused !== undefined && group.tabs.includes(props.focused);
	const endNode = props.groupEnd?.(group.paneGroup);

	const showTab = (pane: PaneId) => {
		props.onChange({ kind: "activate", pane });
		props.onFocus(pane, { by: "tab" });
	};

	const onBodyPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) return;
		if (activePane.pane === props.focused) return;
		const target = event.target;
		if (target instanceof Element && target.closest(CONTROL_SELECTOR) !== null) return;
		props.onFocus(activePane.pane, { by: "press" });
	};

	return (
		<div
			className={`${classes.group} ${isFocused ? classes.groupFocused : ""}`}
			data-focused={isFocused ? "" : undefined}
			data-pane-group={group.paneGroup}
		>
			<div className={classes.tabStrip} data-pane-tabs="">
				<div className={classes.tabList} role="tablist">
					{groupPanes.map((pane) => {
						const isActive = pane.pane === activePane.pane;
						const isPending = pane.pane === group.pending;
						const Icon = pane.icon;
						return (
							<span
								className={`${classes.tab} ${isActive ? classes.tabActive : ""} ${isPending ? classes.tabPending : ""}`}
								data-active={isActive ? "" : undefined}
								data-pane-tab={pane.pane}
								key={pane.pane}
							>
								<button
									aria-selected={isActive}
									className={classes.tabButton}
									onAuxClick={(event) => {
										if (event.button === 1 && pane.closable) props.onClose([pane.pane]);
									}}
									onClick={() => showTab(pane.pane)}
									onDoubleClick={() => {
										if (isPending) props.onChange({ kind: "keep", pane: pane.pane });
									}}
									role="tab"
									type="button"
								>
									{Icon ? (
										<span aria-hidden="true" className={classes.tabIcon}>
											<Icon />
										</span>
									) : null}
									<span className={classes.tabTitle} data-pane-title="">
										{pane.title}
									</span>
									{pane.unseen ? <span aria-hidden="true" className={classes.tabDot} /> : null}
								</button>
								{pane.closable ? (
									<button
										aria-label={`Close ${pane.title}`}
										className={classes.tabClose}
										data-pane-close={pane.pane}
										onClick={() => props.onClose([pane.pane])}
										type="button"
									>
										<CloseIcon />
									</button>
								) : null}
							</span>
						);
					})}
				</div>
				<div className={classes.tabActions}>
					{endNode !== undefined && endNode !== null ? (
						<span className={classes.tabEnd} data-pane-group-end="">
							{endNode}
						</span>
					) : null}
					<PaneTabMenu onClose={props.onClose} onShow={showTab} shown={activePane.pane} tabs={groupPanes} />
				</div>
			</div>
			<div className={classes.paneBody} data-pane-body="" onPointerDown={onBodyPointerDown}>
				{activePane.header ? <div className={classes.paneHeader}>{activePane.header}</div> : null}
				{groupPanes.map((pane) => {
					const isActive = pane.pane === activePane.pane;
					if (!isActive && !pane.keepMounted) return null;
					return (
						<div
							className={`${classes.panePanel} ${isActive ? "" : classes.paneHidden}`}
							hidden={!isActive}
							key={pane.pane}
						>
							<PaneShown value={isActive}>{pane.content}</PaneShown>
						</div>
					);
				})}
			</div>
		</div>
	);
}

function hasVisiblePane(node: PaneNode, panes: ReadonlyMap<PaneId, Pane>): boolean {
	if (node.kind === "group") return node.tabs.some((id) => panes.has(id));
	return node.children.some((child) => hasVisiblePane(child, panes));
}

function firstGroupId(node: PaneNode): PaneGroupId | undefined {
	if (node.kind === "group") return node.paneGroup;
	for (const child of node.children) {
		const found = firstGroupId(child);
		if (found !== undefined) return found;
	}
	return undefined;
}

function lastGroupId(node: PaneNode): PaneGroupId | undefined {
	if (node.kind === "group") return node.paneGroup;
	for (let i = node.children.length - 1; i >= 0; i--) {
		const found = lastGroupId(node.children[i]!);
		if (found !== undefined) return found;
	}
	return undefined;
}

function nodeKey(node: PaneNode, index: number): string {
	return node.kind === "group" ? node.paneGroup : `split-${node.direction}-${index}`;
}
