import type { Transaction } from "@codemirror/state";
import { type LineSource, classifyLines } from "../markdown";

/** Edits the plugin makes itself; they may rewrite update and outcome lines. */
export const PLUGIN_EVENT = "input.daily-rollover";

/** Whether `tr` is a user edit (typing, deleting, pasting, moving lines) that the update lock applies to. */
export function isLockableEdit(tr: Transaction): boolean {
	if (!tr.docChanged || tr.isUserEvent(PLUGIN_EVENT)) return false;
	return tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.isUserEvent("move");
}

/**
 * Whether `tr` changes an update or outcome line of a task. Adding lines around them is fine, and so is
 * removing a whole task together with its updates; changing, joining or removing an update line on its own is not.
 */
export function breaksLockedLines(tr: Transaction, staleThreshold: number): boolean {
	const doc = tr.startState.doc;
	const changes = tr.changes;
	const ranges: { from: number; to: number }[] = [];
	changes.iterChangedRanges((fromA, toA) => ranges.push({ from: fromA, to: toA }));
	const covered = (from: number, to: number) => ranges.some((r) => r.from <= from && r.to >= to && r.from < r.to);

	const first = doc.lineAt(ranges[0].from).number - 1;
	const last = doc.lineAt(ranges[ranges.length - 1].to).number - 1;
	// Extend by one line each way: deleting a line break joins a neighbour into the update line.
	const src: LineSource = { length: doc.lines, line: (i: number) => doc.line(i + 1).text };
	const infos = classifyLines(src, Math.max(0, first - 1), Math.min(doc.lines - 1, last + 1), staleThreshold);
	for (const info of infos) {
		if (info.kind !== "update" && info.kind !== "outcome") continue;
		const line = doc.line(info.line + 1);
		if (!changes.touchesRange(line.from, line.to)) continue;
		if (covered(line.from, line.to)) {
			// Removed: allowed only when its task goes with it.
			const task = doc.line(info.parentLine! + 1);
			if (covered(task.from, task.to)) continue;
			return true;
		}
		// Still there: it must start a line in the new document and keep its text.
		const pos = changes.mapPos(line.from, 1);
		const after = tr.newDoc.lineAt(pos);
		if (after.from !== pos || after.text !== line.text) return true;
	}
	return false;
}
