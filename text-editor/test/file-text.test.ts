import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodeText, EDIT_LIMIT, encodeText, eolsOf, normalizeEol } from "../file-text.ts";

const utf8 = (text: string) => new TextEncoder().encode(text);

describe("decodeText", () => {
	it("reads UTF-8 text as it is, its lines LF", () => {
		assert.deepEqual(decodeText(utf8("a\nb\n")), {
			kind: "text",
			text: "a\nb\n",
			encoding: "utf-8",
			eol: "lf",
		});
	});

	it("keeps the encoding a byte order mark names and the line endings the file has", () => {
		const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8("one\r\ntwo\r\n")]);
		assert.deepEqual(decodeText(bom), {
			kind: "text",
			text: "one\ntwo\n",
			encoding: "utf-8-bom",
			eol: "crlf",
		});
		const utf16 = encodeText("x\ny", "utf-16le", "lf");
		assert.deepEqual(decodeText(utf16), { kind: "text", text: "x\ny", encoding: "utf-16le", eol: "lf" });
		const be = encodeText("x\ry", "utf-16be", "cr");
		assert.deepEqual(decodeText(be), { kind: "text", text: "x\ny", encoding: "utf-16be", eol: "cr" });
	});

	it("reads UTF-16 from its own bytes, not only from what it wrote itself", () => {
		// "A\n" with a byte order mark: FF FE 41 00 0A 00 little endian, FE FF 00 41 00 0A big endian.
		const le = new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x0a, 0x00]);
		assert.deepEqual(decodeText(le), { kind: "text", text: "A\n", encoding: "utf-16le", eol: "lf" });
		const be = new Uint8Array([0xfe, 0xff, 0x00, 0x41, 0x00, 0x0a]);
		assert.deepEqual(decodeText(be), { kind: "text", text: "A\n", encoding: "utf-16be", eol: "lf" });
		// "A\r\nB" little endian, CRLF lines kept as such.
		const crlf = new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x0d, 0x00, 0x0a, 0x00, 0x42, 0x00]);
		assert.deepEqual(decodeText(crlf), { kind: "text", text: "A\nB", encoding: "utf-16le", eol: "crlf" });
		assert.deepEqual(encodeText("A\nB", "utf-16le", "crlf"), crlf);
	});

	it("refuses binary: a NUL byte or bytes that are not UTF-8", () => {
		assert.deepEqual(decodeText(new Uint8Array([0x61, 0x00, 0x62])), { kind: "refused", reason: "binary" });
		assert.deepEqual(decodeText(new Uint8Array([0xff, 0x41, 0x42])), { kind: "refused", reason: "binary" });
	});

	it("refuses a file with mixed line endings rather than rewriting them", () => {
		assert.deepEqual(decodeText(utf8("one\r\ntwo\n")), { kind: "refused", reason: "mixed-eol" });
		assert.deepEqual(decodeText(utf8("one\rtwo\r\n")), { kind: "refused", reason: "mixed-eol" });
	});
});

describe("encodeText", () => {
	it("round-trips every encoding and line ending the editor keeps", () => {
		const samples: readonly [string, "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be", "lf" | "crlf" | "cr"][] = [
			["a\nb\n", "utf-8", "lf"],
			["a\nb\n", "utf-8", "crlf"],
			["a\nb\n", "utf-8", "cr"],
			["héllo\n🌍\n", "utf-8-bom", "lf"],
			["héllo\n🌍\n", "utf-16le", "crlf"],
			["héllo\n🌍\n", "utf-16be", "lf"],
		];
		for (const [text, encoding, eol] of samples) {
			const bytes = encodeText(text, encoding, eol);
			const back = decodeText(bytes);
			assert.equal(back.kind, "text");
			if (back.kind === "text") {
				assert.equal(back.text, text);
				assert.equal(back.encoding, encoding);
				assert.equal(back.eol, eol);
			}
		}
	});

	it("takes a pasted CRLF back to the file's own line ending", () => {
		assert.deepEqual(decodeText(encodeText("a\r\nb\r\n", "utf-8", "crlf")), {
			kind: "text",
			text: "a\nb\n",
			encoding: "utf-8",
			eol: "crlf",
		});
	});

	it("keeps a trailing newline as the text has it, and no newline the text lacks", () => {
		assert.equal(new TextDecoder().decode(encodeText("a", "utf-8", "lf")), "a");
		assert.equal(new TextDecoder().decode(encodeText("a\n", "utf-8", "lf")), "a\n");
		assert.equal(new TextDecoder().decode(encodeText("a\n", "utf-8", "crlf")), "a\r\n");
	});
});

describe("line endings", () => {
	it("names each kind present, not how often", () => {
		assert.deepEqual([...eolsOf("a\nb\n")], ["lf"]);
		assert.deepEqual([...eolsOf("a\r\nb")], ["crlf"]);
		assert.deepEqual([...eolsOf("a\rb")], ["cr"]);
		assert.deepEqual([...eolsOf("a\nb\r\n")].sort(), ["crlf", "lf"]);
		assert.deepEqual([...eolsOf("no newline")], []);
	});

	it("normalizes a draft's text to LF", () => {
		assert.equal(normalizeEol("a\r\nb\rc\nd"), "a\nb\nc\nd");
	});

	it("holds the editing limit Pi Roam's own text read would not exceed", () => {
		assert.equal(EDIT_LIMIT, 512 * 1024);
	});
});
