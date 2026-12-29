// A text file's bytes as the editor reads and writes them: its encoding (UTF-8, UTF-8 with a byte order mark, or
// UTF-16 with one) and its line endings (`lf`, `crlf`, `cr`). A file whose lines end one way throughout keeps them on
// every save; a file with mixed line endings is refused rather than rewritten, and so is anything binary. Pure, no
// Node built-ins, so both facets and the tests import it.

/** The largest file the editor opens, in bytes. */
export const EDIT_LIMIT = 512 * 1024;

/** How text is encoded in its file. */
export type Encoding = "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be";

/** How its lines end. */
export type Eol = "lf" | "crlf" | "cr";

/** Why bytes are no text the editor edits. */
export type RefusalReason = "binary" | "mixed-eol";

/** What bytes are: the text with how it is encoded and where its lines end, or why it is no text. */
export type Decoded =
	| {
			readonly kind: "text";
			readonly text: string;
			readonly encoding: Encoding;
			readonly eol: Eol;
	  }
	| { readonly kind: "refused"; readonly reason: RefusalReason };

/** The encoding a file's first bytes name: a byte order mark, else UTF-8. */
export function encodingOf(bytes: Uint8Array): Encoding {
	if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return "utf-8-bom";
	if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
	if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
	return "utf-8";
}

/** `bytes` decoded as text (`lf` lines: CRLF and CR become LF), or refused: binary (NUL, not UTF-8) or mixed line endings. */
export function decodeText(bytes: Uint8Array): Decoded {
	const encoding = encodingOf(bytes);
	const body = bytes.subarray(encoding === "utf-8-bom" ? 3 : encoding === "utf-8" ? 0 : 2);
	let raw: string;
	try {
		raw = decoderOf(encoding).decode(body);
	} catch {
		return { kind: "refused", reason: "binary" };
	}
	if (raw.includes("\u0000")) return { kind: "refused", reason: "binary" };
	const eols = eolsOf(raw);
	if (eols.size > 1) return { kind: "refused", reason: "mixed-eol" };
	const eol = eols.size === 0 ? "lf" : [...eols][0]!;
	return { kind: "text", text: raw.replace(/\r\n|\r/g, "\n"), encoding, eol };
}

/** How the kinds of line ending a text has, each of `lf`, `crlf` and `cr`. */
export function eolsOf(text: string): ReadonlySet<Eol> {
	const found = new Set<Eol>();
	for (let at = 0; at < text.length; at++) {
		const char = text[at];
		if (char === "\r") {
			if (text[at + 1] === "\n") {
				found.add("crlf");
				at++;
			} else found.add("cr");
		} else if (char === "\n") found.add("lf");
	}
	return found;
}

/** `text` (LF lines) as the bytes of a file in `encoding`, its lines ending `eol`. */
export function encodeText(text: string, encoding: Encoding, eol: Eol): Uint8Array {
	const lf = text.replace(/\r\n|\r/g, "\n");
	const shaped = eol === "lf" ? lf : lf.replace(/\n/g, eol === "crlf" ? "\r\n" : "\r");
	const body =
		encoding === "utf-16le" || encoding === "utf-16be"
			? utf16(shaped, encoding === "utf-16le")
			: new TextEncoder().encode(shaped);
	if (encoding === "utf-16le") return joined(new Uint8Array([0xff, 0xfe]), body);
	if (encoding === "utf-16be") return joined(new Uint8Array([0xfe, 0xff]), body);
	if (encoding === "utf-8-bom") return joined(new Uint8Array([0xef, 0xbb, 0xbf]), body);
	return body;
}

/** Whether `text` holds the same text in LF, CRLF or CR lines (for a restored draft written by another version). */
export function normalizeEol(text: string): string {
	return text.replace(/\r\n|\r/g, "\n");
}

function decoderOf(encoding: Encoding): TextDecoder {
	if (encoding === "utf-16le") return new TextDecoder("utf-16le", { fatal: true, ignoreBOM: true });
	if (encoding === "utf-16be") return new TextDecoder("utf-16be", { fatal: true, ignoreBOM: true });
	return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
}

/** `text` as UTF-16 code units, little or big endian. */
function utf16(text: string, little: boolean): Uint8Array {
	const bytes = new Uint8Array(text.length * 2);
	for (let at = 0; at < text.length; at++) {
		const unit = text.charCodeAt(at);
		bytes[at * 2] = little ? unit & 0xff : unit >> 8;
		bytes[at * 2 + 1] = little ? unit >> 8 : unit & 0xff;
	}
	return bytes;
}

function joined(head: Uint8Array, body: Uint8Array): Uint8Array {
	const bytes = new Uint8Array(head.length + body.length);
	bytes.set(head, 0);
	bytes.set(body, head.length);
	return bytes;
}
