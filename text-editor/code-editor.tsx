// CodeMirror 6 over a file's text, in a shadow root of its own. The page's CSP (`style-src 'self'`) refuses the
// `<style>` elements CodeMirror's styles would otherwise become in the document; in a shadow root its style modules go
// into adopted style sheets, which the CSP allows (the base's own `TextEditor` does the same). The design tokens
// (custom properties) and fonts still reach in. The editor is the one this plugin bundles (`package.json`): the
// host's `TextEditor` is CodeMirror too, but only over a shared text of a thing, not a file's text.

import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, type LanguageSupport, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension, Transaction } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { useEffect, useLayoutEffect, useRef } from "react";

/** What `CodeEditor` takes: the text shown, its language, whether it is the person's to change. */
export type CodeEditorProps = {
	/** The text to show; a value other than the editor's own replaces it whole, without a step of the undo history. */
	readonly value: string;
	readonly language: LanguageSupport | null;
	/** Every change the person makes, the whole text now (LF lines). */
	readonly onChange: (text: string) => void;
	/** What a screen reader names the editor by (the file's path). */
	readonly label: string;
	readonly className?: string;
	/** What a test or a caller writes into `data-text-editor-code`. */
	readonly testId?: string;
};

/** CodeMirror over a file's text (see the file's head). */
export function CodeEditor({ value, language, onChange, label, className, testId }: CodeEditorProps) {
	const element = useRef<HTMLDivElement>(null);
	const view = useRef<EditorView>(undefined);
	const change = useRef(onChange);
	const text = useRef(value);
	const name = useRef(label);
	const languageSlot = useRef(new Compartment());
	const labelSlot = useRef(new Compartment());
	const words = useRef(language);
	useLayoutEffect(() => {
		change.current = onChange;
	});
	useLayoutEffect(() => {
		text.current = value;
	});
	useLayoutEffect(() => {
		words.current = language;
	});
	useLayoutEffect(() => {
		name.current = label;
		view.current?.dispatch({
			effects: labelSlot.current.reconfigure(EditorView.contentAttributes.of({ "aria-label": label })),
		});
	}, [label]);
	useEffect(() => {
		const host = element.current;
		if (host === null) return;
		const shadow = host.shadowRoot ?? shadowOf(host);
		const holder = host.ownerDocument.createElement("div");
		// CSSOM, not a style attribute: the CSP allows the one, not the other.
		holder.style.height = "100%";
		shadow.append(holder);
		const state = EditorState.create({
			doc: text.current,
			extensions: [
				EditorState.lineSeparator.of("\n"),
				EditorView.lineWrapping,
				labelSlot.current.of(EditorView.contentAttributes.of({ "aria-label": name.current })),
				languageSlot.current.of(languageOf(words.current)),
				history(),
				drawSelection(),
				lineNumbers(),
				highlightActiveLine(),
				highlightSelectionMatches(),
				keymap.of([...defaultKeymap, ...searchKeymap, ...historyKeymap, indentWithTab]),
				EditorView.updateListener.of((update) => {
					if (update.docChanged) change.current(update.state.doc.toString());
				}),
				THEME,
			],
		});
		const opened = new EditorView({ parent: holder, root: shadow, state });
		view.current = opened;
		return () => {
			view.current = undefined;
			opened.destroy();
			holder.remove();
		};
		// The editor is made once per mount: another file is another tab, its own component.
	}, []);
	// A language changed for the same editor (no file does that today): reconfigure, keeping history and selection.
	useEffect(() => {
		view.current?.dispatch({ effects: languageSlot.current.reconfigure(languageOf(language)) });
	}, [language]);
	// The text from outside (a reload from disk): replace it whole, not a step of the person's undo history.
	useLayoutEffect(() => {
		const opened = view.current;
		if (opened === undefined) return;
		const now = opened.state.doc.toString();
		if (now === value) return;
		opened.dispatch({
			changes: { from: 0, to: now.length, insert: value },
			annotations: Transaction.addToHistory.of(false),
		});
	}, [value]);
	return <div className={className} data-text-editor-code={testId ?? ""} data-text-editor-editor="" ref={element} />;
}

/** The languages' extension: the colours of the design tokens. */
function languageOf(language: LanguageSupport | null): Extension {
	return language === null ? [] : [language, syntaxHighlighting(COLOURS)];
}

/** `element`'s shadow root, made with the editor's default box: as high as its parent (`:host`). */
function shadowOf(element: HTMLElement): ShadowRoot {
	const shadow = element.attachShadow({ mode: "open" });
	const host = new CSSStyleSheet();
	host.replaceSync(":host { display: block; height: 100%; }");
	shadow.adoptedStyleSheets = [host];
	return shadow;
}

/** Syntax colours in the design tokens' code roles, on any theme (Pilot's included). */
const COLOURS = HighlightStyle.define([
	{
		tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.operatorKeyword],
		color: "var(--semantic-color-text-code-keyword)",
	},
	{ tag: [tags.string, tags.special(tags.string), tags.regexp], color: "var(--semantic-color-text-code-string)" },
	{
		tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
		color: "var(--semantic-color-text-code-comment)",
	},
	{
		tag: [tags.number, tags.bool, tags.null, tags.atom],
		color: "var(--semantic-color-text-code-number, var(--semantic-color-text-code-string))",
	},
	{
		tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
		color: "var(--semantic-color-text-code-function, var(--semantic-color-text-link))",
	},
	{
		tag: [tags.typeName, tags.className, tags.tagName],
		color: "var(--semantic-color-text-code-type, var(--semantic-color-text-primary))",
	},
	{
		tag: [tags.propertyName, tags.attributeName],
		color: "var(--semantic-color-text-code-property, var(--semantic-color-text-primary))",
	},
	{ tag: [tags.heading, tags.strong], fontWeight: "bold" },
	{ tag: tags.emphasis, fontStyle: "italic" },
	{ tag: tags.link, color: "var(--semantic-color-text-link)" },
	{
		tag: [tags.meta, tags.processingInstruction, tags.punctuation, tags.operator],
		color: "var(--semantic-color-text-code-punctuation)",
	},
]);

/** The editor's look: the code typeface and colours of the tokens, the Pilot values where the layout plugin is on. */
const THEME: Extension = EditorView.theme({
	"&": {
		height: "100%",
		color: "var(--pilot-fg, var(--semantic-color-text-primary))",
		backgroundColor: "transparent",
		fontSize: "13px",
	},
	"&.cm-focused": { outline: "none" },
	".cm-content, .cm-line": {
		fontFamily: "var(--semantic-typography-code-primary-font-family, ui-monospace, SFMono-Regular, Menlo, monospace)",
		fontSize: "var(--semantic-typography-code-primary-font-size, 13px)",
		lineHeight: "var(--semantic-typography-code-primary-line-height, 1.5)",
		caretColor: "var(--pilot-fg, var(--semantic-color-text-primary))",
	},
	// `drawSelection` hides the browser's caret and draws its own, black unless told: unseen on a dark theme.
	"&.cm-editor .cm-cursor, &.cm-editor .cm-dropCursor": {
		borderLeft: "2px solid var(--pilot-fg, var(--semantic-color-text-primary))",
	},
	".cm-content": { minHeight: "100%", padding: "10px 0" },
	".cm-scroller": { overflow: "auto" },
	".cm-gutters": {
		backgroundColor: "transparent",
		border: "none",
		color: "var(--pilot-dim, var(--semantic-color-text-tertiary))",
	},
	".cm-activeLine": {
		backgroundColor: "var(--pilot-hover, var(--semantic-color-background-fill-ghost-neutral-hover))",
	},
	".cm-activeLineGutter": {
		backgroundColor: "transparent",
		color: "var(--pilot-fg, var(--semantic-color-text-primary))",
	},
	".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
		backgroundColor: "var(--pilot-selection, var(--semantic-color-background-fill-selected))",
	},
	".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
		backgroundColor: "transparent",
		outline: "1px solid var(--pilot-border-strong, var(--semantic-color-border-primary))",
	},
	".cm-searchMatch": { backgroundColor: "var(--pilot-blocked, var(--semantic-color-background-fill-secondary))" },
	".cm-panels": {
		backgroundColor: "var(--pilot-surface, var(--semantic-color-background-surface))",
		color: "var(--pilot-fg, var(--semantic-color-text-primary))",
		border: "none",
	},
	".cm-textfield": {
		backgroundColor: "var(--pilot-canvas, var(--semantic-color-background-canvas))",
		color: "var(--pilot-fg, var(--semantic-color-text-primary))",
		border: "1px solid var(--pilot-border, var(--semantic-color-border-secondary))",
	},
});
