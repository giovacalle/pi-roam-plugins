// The language a file's name says, for the editor's colours: Markdown, JavaScript and TypeScript, JSON, CSS, HTML and
// Python. Everything else is shown as plain text. Static imports only (the plugin build refuses a literal `import()`),
// so every language here is in the plugin's own script.

import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import type { LanguageSupport } from "@codemirror/language";

/** The CodeMirror language for a file named `name` (its extension), or `null`: plain text. */
export function languageOf(name: string): LanguageSupport | null {
	const match = /\.([^./\\]+)$/.exec(name);
	const extension = match?.[1]?.toLowerCase();
	if (extension === undefined) return null;
	switch (extension) {
		case "js":
		case "mjs":
		case "cjs":
			return javascript();
		case "jsx":
			return javascript({ jsx: true });
		case "ts":
		case "mts":
		case "cts":
			return javascript({ typescript: true });
		case "tsx":
			return javascript({ typescript: true, jsx: true });
		case "json":
		case "jsonc":
			return json();
		case "md":
		case "markdown":
		case "mdx":
			return markdown();
		case "css":
			return css();
		case "html":
		case "htm":
			return html();
		case "py":
			return python();
		default:
			return null;
	}
}
