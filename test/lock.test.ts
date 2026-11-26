import { EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { PLUGIN_EVENT, breaksLockedLines, isLockableEdit } from "../src/editor/lock";

const NOTE = [
	"## P", // 0
	"- [ ] Task (2d)", // 1
	"  - 2026-11-24: First update", // 2
	"  - a plain child", // 3
	"  - 2026-11-25: Second update", // 4
	"- [ ] Other", // 5
].join("\n");

const state = EditorState.create({ doc: NOTE });
const line = (n: number) => state.doc.line(n + 1);
const breaks = (spec: TransactionSpec) => breaksLockedLines(state.update({ userEvent: "input.type", ...spec }), 3);

describe("update lock", () => {
	it("blocks typing inside an update line", () => {
		expect(breaks({ changes: { from: line(2).to - 3, insert: "x" } })).toBe(true);
		expect(breaks({ changes: { from: line(2).from, insert: "x" } })).toBe(true);
	});

	it("blocks deleting an update line on its own", () => {
		expect(breaks({ changes: { from: line(2).from, to: line(3).from } })).toBe(true);
		expect(breaks({ changes: { from: line(2).from, to: line(2).to } })).toBe(true);
	});

	it("blocks joining a neighbour into an update line, or the update into it", () => {
		expect(breaks({ changes: { from: line(2).to, to: line(3).from } })).toBe(true);
		expect(breaks({ changes: { from: line(1).to, to: line(2).from } })).toBe(true);
	});

	it("allows a new line after an update and edits to other lines", () => {
		expect(breaks({ changes: { from: line(4).to, insert: "\n  - " } })).toBe(false);
		expect(breaks({ changes: { from: line(3).to, insert: " more" } })).toBe(false);
		expect(breaks({ changes: { from: line(1).from + 6, insert: "Big " } })).toBe(false);
	});

	it("allows deleting the whole task with its updates", () => {
		expect(breaks({ changes: { from: line(1).from, to: line(5).from } })).toBe(false);
	});

	it("locks outcome lines too", () => {
		const s = EditorState.create({ doc: "- [x] T\n  - 2026-11-26 [Outcome]: done" });
		const tr = s.update({ userEvent: "input.type", changes: { from: s.doc.length, insert: "!" } });
		expect(breaksLockedLines(tr, 3)).toBe(true);
	});

	it("only applies to user edits", () => {
		const edit = { changes: { from: line(2).to, insert: "x" } };
		expect(isLockableEdit(state.update({ ...edit, userEvent: "input.type" }))).toBe(true);
		expect(isLockableEdit(state.update({ ...edit, userEvent: "delete.backward" }))).toBe(true);
		expect(isLockableEdit(state.update({ ...edit, userEvent: PLUGIN_EVENT }))).toBe(false);
		expect(isLockableEdit(state.update({ ...edit, userEvent: "undo" }))).toBe(false);
		expect(isLockableEdit(state.update({ ...edit, userEvent: "redo" }))).toBe(false);
		expect(isLockableEdit(state.update({ ...edit, userEvent: "indent" }))).toBe(true);
		expect(isLockableEdit(state.update(edit))).toBe(false);
	});
});
