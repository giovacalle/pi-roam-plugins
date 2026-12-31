import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import type { Tool } from "@earendil-works/pi-roam/v1/worker";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Type } from "typebox";

import { PiMcpBridge, piToolFingerprint, planToolProjection } from "../worker/bridge.ts";

const raw = (schema: unknown): Tool["parameters"] => schema as Tool["parameters"];
const route: Tool = {
	name: "route",
	description: "Choose a provider",
	parameters: Type.Object({
		provider: Type.Optional(Type.Union([Type.Literal("antigravity-acp"), Type.Literal("other")])),
	}),
};
function tool(parameters: unknown, name = "probe"): Tool {
	return { name, description: name, parameters: raw(parameters) };
}
// biome-ignore lint/suspicious/noExplicitAny: a JSON Schema the assertions walk into.
function projectedSchema(input: Tool): Record<string, any> {
	const [rows, omissions] = JSON.parse(piToolFingerprint([input]));
	assert.deepEqual(omissions, []);
	assert.equal(rows.length, 1);
	return rows[0][2];
}
function omitted(parameters: unknown, reason: string): void {
	const input = tool(parameters);
	const bridge = new PiMcpBridge({ tools: [input, route], onCall: async () => ({ content: [] }) });
	assert.deepEqual(bridge.omissions, [{ name: "probe", reason: `schema omitted (${reason})` }]);
	assert.deepEqual(planToolProjection([input]), bridge.omissions);
	const [rows, omissions] = JSON.parse(bridge.fingerprint);
	assert.deepEqual(
		rows.map(([name]: [string]) => name),
		["pi_route"],
	);
	assert.deepEqual(omissions, bridge.omissions);
}
const property = (value: unknown) => ({ type: "object", properties: { value } });
function nested(depth: number): object {
	let schema: object = { type: "string" };
	for (let level = 0; level < depth; level++) schema = property(schema);
	return schema;
}

describe("MCP schema projection", () => {
	it("preserves optional literal unions and falsy constants", () => {
		assert.deepEqual(projectedSchema(route), {
			type: "object",
			properties: {
				provider: {
					anyOf: [
						{ type: "string", const: "antigravity-acp", enum: ["antigravity-acp"] },
						{ type: "string", const: "other", enum: ["other"] },
					],
				},
			},
		});
		assert.partialDeepStrictEqual(
			projectedSchema(
				tool(Type.Object({ flag: Type.Literal(false), count: Type.Literal(0), nothing: Type.Null() })),
			),
			{
				properties: {
					flag: { type: "boolean", const: false, enum: [false] },
					count: { type: "number", const: 0, enum: [0] },
					nothing: { type: "null" },
				},
			},
		);
		assert.partialDeepStrictEqual(projectedSchema(tool(property({ const: null }))), {
			properties: { value: { const: null, enum: [null] } },
		});
	});

	it("preserves supported validation keywords and unconstrained properties", () => {
		const parameters = Type.Object(
			{
				free: Type.Unknown(),
				value: Type.Optional(Type.Number({ multipleOf: 0.5, exclusiveMinimum: 0, exclusiveMaximum: 10 })),
				list: Type.Array(Type.String({ minLength: 1, pattern: "^x" }), {
					uniqueItems: true,
					minItems: 1,
					maxItems: 3,
				}),
			},
			{ additionalProperties: false, minProperties: 1, maxProperties: 3 },
		);
		assert.deepEqual(projectedSchema(tool(parameters)), {
			type: "object",
			required: ["free", "list"],
			additionalProperties: false,
			minProperties: 1,
			maxProperties: 3,
			properties: {
				free: {},
				value: { type: "number", multipleOf: 0.5, exclusiveMinimum: 0, exclusiveMaximum: 10 },
				list: {
					type: "array",
					items: { type: "string", minLength: 1, pattern: "^x" },
					uniqueItems: true,
					minItems: 1,
					maxItems: 3,
				},
			},
		});
	});

	it("rejects the whole tool rather than widening a nested constraint", () => {
		for (const value of [
			{ type: "string", not: { const: "" } },
			{ anyOf: [{ type: "string" }, { not: {} }] },
			{ type: "array", items: { allOf: [{ type: "object" }, { patternProperties: { "^x": {} } }] } },
			{ $ref: "#/definitions/value" },
		])
			omitted(property(value), "unsupported_keyword");
	});

	it("projects string-keyed records and local references", () => {
		assert.deepEqual(projectedSchema(tool(Type.Object({ env: Type.Record(Type.String(), Type.String()) }))), {
			type: "object",
			required: ["env"],
			properties: { env: { type: "object", additionalProperties: { type: "string" } } },
		});
		const local = projectedSchema(
			tool({
				type: "object",
				$defs: { Name: { type: "string", minLength: 1 } },
				definitions: { Other: { type: "number" } },
				properties: { a: { $ref: "#/$defs/Name", description: "name" }, b: { $ref: "#/definitions/Other" } },
			}),
		);
		assert.deepEqual(local, {
			type: "object",
			properties: { a: { type: "string", minLength: 1, description: "name" }, b: { type: "number" } },
		});
		assert.doesNotMatch(JSON.stringify(local), /\$ref|\$defs|definitions/);
		const cyclic = Type.Cyclic({ A: Type.Object({ x: Type.String() }), B: Type.Object({ a: Type.Ref("A") }) }, "B");
		assert.deepEqual(projectedSchema(tool(cyclic)), {
			type: "object",
			required: ["a"],
			properties: {
				a: { type: "object", required: ["x"], properties: { x: { type: "string" } } },
			},
		});
	});

	it("still omits recursive references, tuples and other pattern properties", () => {
		omitted(Type.Cyclic({ Node: Type.Object({ next: Type.Optional(Type.Ref("Node")) }) }, "Node"), "cyclic_schema");
		omitted(
			{
				type: "object",
				$defs: { Self: { type: "object", properties: { self: { $ref: "#/$defs/Self" } } } },
				properties: { root: { $ref: "#/$defs/Self" } },
			},
			"cyclic_schema",
		);
		omitted(property(Type.Tuple([Type.String(), Type.Number()])), "unsupported_keyword");
		omitted(property(Type.Record(Type.Number(), Type.String())), "unsupported_keyword");
		omitted(
			property({ type: "object", patternProperties: { "^.*$": { type: "string" } }, additionalProperties: false }),
			"unsupported_keyword",
		);
		omitted(
			property({ type: "object", patternProperties: { "^.*$": {} }, properties: { a: {} } }),
			"unsupported_keyword",
		);
		omitted(property({ type: "object", $defs: { Name: { type: "string" } } }), "unsupported_keyword");
		omitted({ type: "object", $defs: {}, properties: { a: { $ref: "#/$defs/Missing" } } }, "unsupported_keyword");
		omitted(
			{
				type: "object",
				$defs: { Name: { type: "string" } },
				properties: { a: { $ref: "#/$defs/Name", minLength: 1 } },
			},
			"unsupported_keyword",
		);
		omitted(
			{
				type: "object",
				$defs: { Name: { type: "string" } },
				properties: { a: { $ref: "https://example.com/Name" } },
			},
			"unsupported_keyword",
		);
		let invoked = 0;
		const accessor = { type: "object", properties: { a: { $ref: "#/$defs/Name" } } };
		Object.defineProperty(accessor, "$defs", {
			enumerable: true,
			get() {
				invoked++;
				return { Name: { type: "string" } };
			},
		});
		omitted(accessor, "unsupported_keyword");
		omitted(
			{
				type: "object",
				$defs: new Proxy(
					{},
					{
						ownKeys() {
							invoked++;
							return [];
						},
					},
				),
				properties: {},
			},
			"unsupported_keyword",
		);
		assert.equal(invoked, 0);
	});

	it("rejects malformed values, unsafe names and non-object roots", () => {
		for (const value of [
			{ enum: [] },
			{ enum: ["x", {}] },
			{ anyOf: [] },
			{ multipleOf: 0 },
			{ multipleOf: -1 },
			{ minimum: undefined },
			{ minimum: Infinity },
			{ minItems: -1 },
			{ type: ["string", "invalid"] },
		])
			omitted(property(value), "invalid_keyword_value");
		omitted(JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string"}}}'), "unsafe_property_name");
		omitted({ properties: { value: { type: "string" } } }, "not_object");
		omitted({ type: "string" }, "not_object");
	});

	it("keeps typeless nested schemas typeless instead of inferring contradictory types", () => {
		const value = { const: 5, items: { type: "string" } };
		assert.deepEqual(projectedSchema(tool(property(value))).properties.value, {
			const: 5,
			enum: [5],
			items: { type: "string" },
		});
	});

	it("supports ordinary TypeBox modifiers but rejects hidden validators", () => {
		assert.deepEqual(projectedSchema(tool(Type.Object({ value: Type.Readonly(Type.Optional(Type.String())) }))), {
			type: "object",
			properties: { value: { type: "string" } },
		});
		omitted(Type.Object({ value: Type.Refine(Type.String(), (text) => text.length > 2) }), "unsupported_keyword");
		const hidden = { type: "string" };
		Object.defineProperty(hidden, "~validator", { value: () => false });
		omitted(property(hidden), "unsupported_keyword");
		omitted(property({ "~kind": "Custom", type: "string" }), "unsupported_keyword");
	});

	it("rejects symbols, custom prototypes, accessors and proxies without invoking them", () => {
		let invoked = 0;
		const accessor = {};
		Object.defineProperty(accessor, "type", {
			enumerable: true,
			get() {
				invoked++;
				throw new Error("no");
			},
		});
		const proxy = new Proxy(
			{ type: "string" },
			{
				ownKeys() {
					invoked++;
					throw new Error("no");
				},
			},
		);
		const revoked = Proxy.revocable({}, {});
		revoked.revoke();
		class Custom {
			type = "string";
		}
		for (const value of [
			accessor,
			proxy,
			revoked.proxy,
			new Custom(),
			{ type: "string", [Symbol("validator")]: true },
		]) {
			omitted(property(value), "unsupported_keyword");
		}
		assert.equal(invoked, 0);
	});

	it("rejects proxied, non-object and non-plain keyword maps without invoking them", () => {
		let invoked = 0;
		const trapped = () =>
			new Proxy(
				{},
				{
					ownKeys() {
						invoked++;
						return [];
					},
				},
			);
		const accessor = {};
		Object.defineProperty(accessor, "a", {
			enumerable: true,
			get() {
				invoked++;
				return {};
			},
		});
		class Custom {
			a = { type: "string" };
		}
		for (const wrap of [
			(map: unknown) => ({ type: "object", $defs: map, properties: {} }),
			(map: unknown) => property({ type: "object", patternProperties: map }),
			(map: unknown) => ({ type: "object", properties: map }),
		]) {
			omitted(wrap(trapped()), "unsupported_keyword");
			for (const map of ["x", null, [], new Custom(), accessor, { [Symbol("s")]: {} }])
				omitted(wrap(map), "invalid_keyword_value");
		}
		assert.equal(invoked, 0);
	});

	it("does not invoke array iterators, getters or proxy traps", () => {
		let invoked = 0;
		const customIterator = ["x"];
		Object.defineProperty(customIterator, Symbol.iterator, {
			value: function* () {
				invoked++;
				yield "x";
			},
		});
		const accessor = ["x"];
		Object.defineProperty(accessor, 0, {
			get() {
				invoked++;
				return "x";
			},
		});
		const proxy = new Proxy(["x"], {
			get() {
				invoked++;
				return 1e9;
			},
		});
		class List extends Array<string> {}
		for (const value of [customIterator, accessor, proxy, List.from(["x"])])
			omitted(property({ enum: value }), "unsupported_keyword");
		const holey = ["x"];
		holey[2] = "y";
		omitted(property({ enum: holey }), "invalid_keyword_value");
		assert.equal(invoked, 0);
	});

	it("drops non-scalar defaults without walking cyclic or deeply nested metadata", () => {
		const cyclic: Record<string, unknown> = {};
		cyclic.self = cyclic;
		let deep: unknown = "leaf";
		for (let i = 0; i < 100_000; i++) deep = [deep];
		const parameters = {
			type: "object",
			description: undefined,
			examples: cyclic,
			properties: {
				a: { type: "object", default: cyclic },
				b: { type: "array", default: deep },
				c: { type: "boolean", default: false },
				d: { type: "string", title: undefined, default: "fast" },
			},
		};
		assert.deepEqual(projectedSchema(tool(parameters)), {
			type: "object",
			properties: {
				a: { type: "object" },
				b: { type: "array" },
				c: { type: "boolean", default: false },
				d: { type: "string", default: "fast" },
			},
		});
	});

	it("detects cycles while permitting ordinary shared subschemas", () => {
		const cyclic: Record<string, unknown> = { type: "object" };
		cyclic.properties = { a: cyclic, b: cyclic };
		omitted(cyclic, "cyclic_schema");
		const shared = { type: "string", minLength: 1 };
		assert.deepEqual(projectedSchema(tool({ type: "object", properties: { a: shared, b: shared } })).properties, {
			a: shared,
			b: shared,
		});
	});

	it("bounds depth, output size and total work before expanding shared fan-out", () => {
		assert.equal(projectedSchema(tool(nested(16))).type, "object");
		omitted(nested(17), "too_deep");
		omitted(property({ type: "string", description: "x".repeat(70_000) }), "too_large");
		omitted(property({ type: "string", description: "π".repeat(40_000) }), "too_large");
		omitted(property({ type: "string", description: "\u0000".repeat(20_000) }), "too_large");
		let dag: object = { type: "string" };
		for (let i = 0; i < 16; i++) dag = { type: "object", properties: { a: dag, b: dag, c: dag, d: dag } };
		const visits = mock.method(Object, "getOwnPropertyNames");
		try {
			omitted(dag, "too_large");
			assert.ok(visits.mock.callCount() < 100_000);
		} finally {
			visits.mock.restore();
		}
		omitted(property({ enum: new Array(2 ** 32 - 1) }), "too_large");
	});

	it("caps omitted and oversized timeouts on Pi's built-in bash when the worker marks it built in", async () => {
		const bash: Tool = {
			name: "bash",
			description: "Run a command",
			parameters: raw(
				Type.Object({ command: Type.String(), timeout: Type.Optional(Type.Number()) }),
			) as Tool["parameters"],
		};
		const calls: Array<Record<string, unknown>> = [];
		const bridge = new PiMcpBridge({
			tools: [bash, route],
			onCall: async (invocation) => {
				calls.push(invocation.arguments);
				return { content: [{ type: "text" as const, text: "ok" }] };
			},
			isBuiltinTool: (name) => name === "bash",
		});
		const descriptor = await bridge.start();
		if (!descriptor || !("url" in descriptor)) throw new Error("bridge missing");
		const client = new Client({ name: "bash-cap-test", version: "1" }, { capabilities: {} });
		const transport = new StreamableHTTPClientTransport(new URL(descriptor.url), {
			requestInit: { headers: Object.fromEntries(descriptor.headers.map(({ name, value }) => [name, value])) },
		});
		try {
			await client.connect(transport as Parameters<typeof client.connect>[0]);
			await client.callTool({ name: "pi_bash", arguments: { command: "ls" } });
			const oversized = await client.callTool({ name: "pi_bash", arguments: { command: "ls", timeout: 400 } });
			await client.callTool({ name: "pi_bash", arguments: { command: "ls", timeout: 30 } });
			assert.deepEqual(calls, [
				{ command: "ls", timeout: 150 },
				{ command: "ls", timeout: 150 },
				{ command: "ls", timeout: 30 },
			]);
			const content = (oversized.content as Array<{ type: string; text: string }>) ?? [];
			assert.match(content[0]?.text ?? "", /timeout 400 s lowered to 150 s/u);
		} finally {
			await client.close();
			await bridge.close();
		}
	});

	it("advertises exact choices over MCP and retains original call-time validation", async () => {
		const onCall = mock.fn(async () => ({ content: [{ type: "text" as const, text: "ok" }] }));
		const bridge = new PiMcpBridge({ tools: [route], onCall });
		const descriptor = await bridge.start();
		if (!descriptor || !("url" in descriptor)) throw new Error("bridge missing");
		const client = new Client({ name: "schema-test", version: "1" }, { capabilities: {} });
		const transport = new StreamableHTTPClientTransport(new URL(descriptor.url), {
			requestInit: { headers: Object.fromEntries(descriptor.headers.map(({ name, value }) => [name, value])) },
		});
		try {
			await client.connect(transport as Parameters<typeof client.connect>[0]);
			const catalog = await client.listTools();
			assert.partialDeepStrictEqual(catalog.tools[0]?.inputSchema.properties?.provider, {
				anyOf: [{ const: "antigravity-acp" }, { const: "other" }],
			});
			assert.deepEqual(await client.listTools(), catalog);
			assert.equal((await client.callTool({ name: "pi_route", arguments: { provider: "invalid" } })).isError, true);
			assert.equal(onCall.mock.callCount(), 0);
			assert.ok(!(await client.callTool({ name: "pi_route", arguments: { provider: "antigravity-acp" } })).isError);
			assert.equal(onCall.mock.callCount(), 1);
		} finally {
			await client.close();
			await bridge.close();
		}
	});
});
