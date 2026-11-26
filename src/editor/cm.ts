import type { Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { MarkdownView } from "obsidian";
import { type BlockEdit, type LineSource, minimalChange } from "../markdown";
import { PLUGIN_EVENT } from "./lock";

/** 0-based line access over a CM6 document, without copying it. */
export function docLines(doc: Text): LineSource {
	return { length: doc.lines, line: (i: number) => doc.line(i + 1).text };
}

/** Materialise the lines of a document (for edits that need a plain array). */
export function docArray(doc: Text): string[] {
	return doc.toString().split("\n");
}

export function cmOf(view: MarkdownView): EditorView | null {
	// Obsidian exposes the CM6 view on its Editor wrapper.
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const cm = (view.editor as any)?.cm;
	return cm instanceof EditorView ? cm : null;
}

export function applyBlockEdit(view: EditorView, edit: BlockEdit): void {
	const doc = view.state.doc;
	const from = doc.line(edit.fromLine + 1).from;
	const to = doc.line(edit.toLine + 1).to;
	const insert = edit.lines.join("\n");
	let selection: { anchor: number } | undefined;
	if (edit.cursor) {
		const offset = edit.lines.slice(0, edit.cursor.line - edit.fromLine).reduce((n, l) => n + l.length + 1, 0);
		selection = { anchor: from + offset + edit.cursor.ch };
	}
	view.dispatch({ changes: { from, to, insert }, selection, userEvent: PLUGIN_EVENT, scrollIntoView: !!selection });
	if (selection) view.focus();
}

/** Replace the whole document with `next`, touching only the changed span (keeps undo and cursor sane). */
export function applyText(view: EditorView, next: string): void {
	const change = minimalChange(view.state.doc.toString(), next);
	if (change) view.dispatch({ changes: change, userEvent: PLUGIN_EVENT });
}
