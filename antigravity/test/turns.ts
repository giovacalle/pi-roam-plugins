// What the runtime and provider tests share: a model, one tool, and the messages of a turn.

import type { AssistantMessage, Context, Model, ToolCall, ToolResultMessage } from "@earendil-works/pi-roam/v1/worker";
import { Type } from "typebox";
import type { API_ID } from "../core/models.ts";

export const TEST_MODEL: Model<typeof API_ID> = {
	id: "gemini-test",
	name: "Gemini Test",
	api: "antigravity-acp",
	provider: "antigravity-acp",
	baseUrl: "",
	reasoning: true,
	input: ["text", "image"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 1_000_000,
	maxTokens: 8_192,
};

export const ECHO: NonNullable<Context["tools"]> = [
	{ name: "echo", description: "Echo text", parameters: Type.Object({ text: Type.String() }) },
];

export const IMAGE = { type: "image" as const, data: "aGVsbG8=", mimeType: "image/png" };

export function asking(content: string, tools?: Context["tools"]): Context {
	return { messages: [{ role: "user", content, timestamp: 1 }], ...(tools ? { tools } : {}) };
}

export function toolCalls(message: AssistantMessage): ToolCall[] {
	return message.content.filter((block) => block.type === "toolCall");
}

/** `context` after `message`, with each of its tool calls answered by `answer`. */
export function answered(context: Context, message: AssistantMessage, answer: (call: ToolCall) => string): Context {
	const results = toolCalls(message).map(
		(call, index): ToolResultMessage => ({
			role: "toolResult",
			toolCallId: call.id,
			toolName: call.name,
			content: [{ type: "text", text: answer(call) }],
			isError: false,
			timestamp: index + 2,
		}),
	);
	return { ...context, messages: [...context.messages, message, ...results] };
}
