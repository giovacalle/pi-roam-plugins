// The maker of the plugin's names, in a module of its own so every file imports it without a cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

export const statusBarPlugin = plugin("pi-roam-status-bar");
