export const PACKAGE_VERSION = "0.1.0";
export const ACP_SDK_VERSION = "2.15.0";
export const ACP_PROTOCOL_VERSION = 1;
export const MANAGED_AUTH_MARKER = "pi-antigravity-acp:managed-by-antigravity";
export const PERMISSION_TOOL_NAME = "antigravity_acp_permission";
export const QUESTION_TOOL_NAME = "antigravity_acp_question";
export const PERMISSION_RESULT_KIND = "pi-antigravity-acp-permission-v1";
export const QUOTA_REQUEST_CHANNEL = "antigravity-acp:quota:request";
export const ERROR_DIAGNOSTIC_TYPE = "antigravity-acp:error";
export const DEFAULT_MAX_BINDINGS = 4;
export const DEFAULT_BINDING_IDLE_MS = 5 * 60_000;
// About 840 MB with four live sessions on one Antigravity server.
export const DEFAULT_MAX_SESSIONS_PER_PROCESS = 4;

export type PermissionMode = "default" | "auto_edit" | "yolo";
export type RuntimeUpdateMode = "automatic" | "notify" | "manual";
export type ToolActivityMode = "off" | "compact" | "full";

export function isPermissionMode(value: unknown): value is PermissionMode {
	return value === "default" || value === "auto_edit" || value === "yolo";
}

export function isRuntimeUpdateMode(value: unknown): value is RuntimeUpdateMode {
	return value === "automatic" || value === "notify" || value === "manual";
}

export function isToolActivityMode(value: unknown): value is ToolActivityMode {
	return value === "off" || value === "compact" || value === "full";
}

export function permissionModeLabel(mode: PermissionMode): string {
	if (mode === "auto_edit") return "auto-edit";
	return mode;
}
