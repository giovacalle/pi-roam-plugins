// Herdr's own two icons, as in its title bar. `GitBranchIcon` is Lucide's git-branch (ISC, © Lucide Icons and
// Contributors, https://lucide.dev/license).

import type { ReactNode } from "react";
import styles from "./chat-tab.module.css";

export function MachineIcon() {
	return (
		<Icon strokeWidth={1.5}>
			<rect height="7" rx="2" width="17" x="3.5" y="4" />
			<rect height="7" rx="2" width="17" x="3.5" y="13" />
		</Icon>
	);
}

export function GitBranchIcon() {
	return (
		<Icon strokeWidth={2}>
			<path d="M15 6a9 9 0 0 0-9 9V3" />
			<circle cx="18" cy="6" r="3" />
			<circle cx="6" cy="18" r="3" />
		</Icon>
	);
}

function Icon({ strokeWidth, children }: { readonly strokeWidth: number; readonly children: ReactNode }) {
	return (
		<svg
			aria-hidden="true"
			className={styles.icon}
			fill="none"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth={strokeWidth}
			viewBox="0 0 24 24"
		>
			{children}
		</svg>
	);
}
