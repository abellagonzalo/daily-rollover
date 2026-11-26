import { EditorState, type Extension, type Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { Notice, editorInfoField, editorLivePreviewField, moment, setIcon } from "obsidian";
import {
	type LineInfo,
	type LineSource,
	type TaskState,
	addTaskEdit,
	classifyLines,
	owningTaskLine,
	parseTaskLine,
	projectEnd,
	projectHeadingLine,
} from "../markdown";
import type DailyRolloverPlugin from "../main";
import { applyBlockEdit, docArray, docLines } from "./cm";
import { breaksLockedLines, isLockableEdit } from "./lock";

/** Dispatch to force decorations to recompute (e.g. after a settings change). */
export const refreshEffect = StateEffect.define<null>();

const STANDUP_TOOLTIP = "Will be automatically removed on next rollover.";
const LOCKED_TOOLTIP = "Rolled over from an earlier note. Close or cancel it instead of deleting it, to keep its history.";
const HEADING_RE = /^#{1,6} /;
const CHILD_DATE_RE = /^(\s*[-*+] )(\d[^\s:]*)/;

// ---------------------------------------------------------------- Task blocks (cards)

interface TaskBlock {
	first: number; // task line (0-based)
	last: number; // last line of the block (its last indented child, or the task line)
	state: TaskState;
	stale: boolean;
}

/**
 * Task blocks in `infos`: the task line, its indented children, and any blank lines between them. A block that
 * crosses the edge of `infos` is cut there.
 */
function taskBlocks(infos: LineInfo[]): TaskBlock[] {
	const out: TaskBlock[] = [];
	let block: TaskBlock | null = null;
	for (const info of infos) {
		if (info.kind === "task") {
			block = { first: info.line, last: info.line, state: info.state!, stale: !!info.stale };
			out.push(block);
		} else if (info.kind === "heading") {
			block = null;
		} else if (info.parentLine !== undefined) {
			if (!block || block.first !== info.parentLine) {
				// The task line is above `infos`: start the block at the first line we have.
				block = { first: info.line, last: info.line, state: info.parentState!, stale: false };
				out.push(block);
			}
			block.last = info.line;
		}
	}
	return out;
}

function cardClass(b: Pick<TaskBlock, "state" | "stale">): string {
	return `dr-card dr-card-${b.state}` + (b.stale ? " dr-card-stale" : "");
}

/** Open tasks (new and rolled) can take updates. */
function isOpen(b: Pick<TaskBlock, "state">): boolean {
	return b.state === "new" || b.state === "rolled";
}

/** Open cards end with the "Append update" row; `[s]` cards with no children end with the purge note. */
function endsWithRow(b: TaskBlock): boolean {
	return isOpen(b) || (b.state === "standup_yesterday" && b.first === b.last);
}

// ---------------------------------------------------------------- Inline widgets

function pill(cls: string, text: string, title: string, icon?: string): HTMLElement {
	const el = document.createElement("span");
	el.className = `dr-pill ${cls}`;
	if (icon) setIcon(el.createSpan({ cls: "dr-pill-icon" }), icon);
	el.appendText(text);
	el.title = title;
	el.setAttribute("aria-label", title);
	return el;
}

class CounterWidget extends WidgetType {
	constructor(
		readonly n: number,
		readonly stale: boolean,
	) {
		super();
	}
	eq(other: CounterWidget): boolean {
		return other.n === this.n && other.stale === this.stale;
	}
	toDOM(): HTMLElement {
		const title = this.stale ? `Rolled over ${this.n} times — stale` : `Rolled over ${this.n} times`;
		return pill("dr-counter-pill" + (this.stale ? " is-stale" : ""), `${this.n}d`, title);
	}
}

class LockedWidget extends WidgetType {
	eq(): boolean {
		return true;
	}
	toDOM(): HTMLElement {
		return pill("dr-locked-pill", "Locked", LOCKED_TOOLTIP, "lock");
	}
}

class OutcomeWidget extends WidgetType {
	constructor(readonly cancelled: boolean) {
		super();
	}
	eq(other: OutcomeWidget): boolean {
		return other.cancelled === this.cancelled;
	}
	toDOM(): HTMLElement {
		const label = this.cancelled ? "Cancelled" : "Outcome";
		return pill("dr-outcome-pill" + (this.cancelled ? " is-cancelled" : ""), label, `${label}: how the task was resolved`, this.cancelled ? "x" : "check");
	}
}

/** Live Preview hides a heading's "## "; projects show it as a muted marker, as in the mock-up. */
/** "Nov 26" for dates in the current year, "Nov 26, 2025" otherwise; null if `raw` isn't a date in `format`. */
function shortDate(raw: string, format: string): string | null {
	const m = moment(raw, format, true);
	if (!m.isValid()) return null;
	return m.format(m.year() === moment().year() ? "MMM D" : "MMM D, YYYY");
}

/** Live Preview shows update and outcome dates short ("Nov 26"); the full date is in the tooltip. */
class DateWidget extends WidgetType {
	constructor(
		readonly label: string,
		readonly raw: string,
	) {
		super();
	}
	eq(other: DateWidget): boolean {
		return other.label === this.label && other.raw === this.raw;
	}
	toDOM(): HTMLElement {
		const el = document.createElement("span");
		el.className = "dr-child-date";
		el.textContent = this.label;
		el.title = this.raw;
		return el;
	}
}

class HeadingMarkWidget extends WidgetType {
	constructor(readonly marks: string) {
		super();
	}
	eq(other: HeadingMarkWidget): boolean {
		return other.marks === this.marks;
	}
	toDOM(): HTMLElement {
		const el = document.createElement("span");
		el.className = "dr-heading-mark";
		el.textContent = this.marks;
		el.setAttribute("aria-hidden", "true");
		return el;
	}
}

class StandupWidget extends WidgetType {
	eq(): boolean {
		return true;
	}
	toDOM(): HTMLElement {
		return pill("dr-standup-pill", "Standup", STANDUP_TOOLTIP);
	}
}

// ---------------------------------------------------------------- Block widgets (rows inside a card)

abstract class CardRowWidget extends WidgetType {
	constructor(readonly cls: string) {
		super();
	}
	eq(other: CardRowWidget): boolean {
		return other.constructor === this.constructor && other.cls === this.cls;
	}
	protected row(extra: string): HTMLElement {
		const el = document.createElement("div");
		el.className = `dr-card-row ${extra} ${this.cls}`;
		return el;
	}
}

class AppendUpdateWidget extends CardRowWidget {
	constructor(
		cls: string,
		private plugin: DailyRolloverPlugin,
	) {
		super(cls);
	}
	toDOM(view: EditorView): HTMLElement {
		const row = this.row("dr-append-row");
		const button = row.createEl("button", { cls: "dr-append-button", attr: { type: "button" } });
		setIcon(button.createSpan({ cls: "dr-append-icon" }), "plus");
		button.appendText("Append update");
		button.title = "Append a dated update under this task";
		button.addEventListener("mousedown", (e) => e.preventDefault());
		button.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const lines = docArray(view.state.doc);
			// The row sits right after the block's last line.
			const taskLine = owningTaskLine(lines, view.state.doc.lineAt(view.posAtDOM(row)).number - 1);
			if (taskLine === null) return;
			void this.plugin.addUpdate(view, taskLine);
		});
		return row;
	}
	ignoreEvent(): boolean {
		return true;
	}
}

/** Ends every project: adds an empty task after its last one and puts the cursor on it. */
class AddTaskWidget extends CardRowWidget {
	toDOM(view: EditorView): HTMLElement {
		const row = this.row("dr-add-task-row");
		const button = row.createEl("button", { cls: "dr-append-button dr-add-task-button", attr: { type: "button" } });
		setIcon(button.createSpan({ cls: "dr-append-icon" }), "plus");
		button.appendText("Add task");
		button.title = "Add a new task to this project";
		button.addEventListener("mousedown", (e) => e.preventDefault());
		button.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const lines = docArray(view.state.doc);
			// The row sits right after the project's last line.
			const heading = projectHeadingLine(lines, view.state.doc.lineAt(view.posAtDOM(row)).number - 1);
			if (heading === null) return;
			applyBlockEdit(view, addTaskEdit(lines, heading));
		});
		return row;
	}
	ignoreEvent(): boolean {
		return true;
	}
}

class PurgeNoteWidget extends CardRowWidget {
	toDOM(): HTMLElement {
		const row = this.row("dr-purge-row");
		setIcon(row.createSpan({ cls: "dr-purge-icon" }), "clock");
		row.appendText("Auto-purges on next rollover");
		row.title = STANDUP_TOOLTIP;
		return row;
	}
}

/** Block widgets can't come from a ViewPlugin, so the card rows live in a StateField over the whole note. */
function cardRows(state: EditorState, plugin: DailyRolloverPlugin): DecorationSet {
	if (!(state.field(editorLivePreviewField, false) ?? false)) return Decoration.none;
	if (!plugin.dailyNotes.isDailyNote(state.field(editorInfoField, false)?.file)) return Decoration.none;
	const doc = state.doc;
	const infos = classifyLines(docLines(doc), 0, doc.lines - 1, plugin.settings.staleThreshold);
	const decos: Range<Decoration>[] = [];
	for (const b of taskBlocks(infos)) {
		const cls = cardClass(b);
		if (isOpen(b)) {
			const widget = new AppendUpdateWidget(`${cls} dr-card-last`, plugin);
			decos.push(Decoration.widget({ widget, block: true, side: 1 }).range(doc.line(b.last + 1).to));
		} else if (b.state === "standup_yesterday") {
			const widget = new PurgeNoteWidget(cls + (b.first === b.last ? " dr-card-last" : ""));
			decos.push(Decoration.widget({ widget, block: true, side: 1 }).range(doc.line(b.first + 1).to));
		}
	}
	const lines = docArray(doc);
	lines.forEach((text, i) => {
		if (!/^## /.test(text)) return;
		// side 2: after the last card's own row, which sits at the same position.
		const widget = new AddTaskWidget("");
		decos.push(Decoration.widget({ widget, block: true, side: 2 }).range(doc.line(projectEnd(lines, i) + 1).to));
	});
	return Decoration.set(decos, true);
}

function cardRowsField(plugin: DailyRolloverPlugin): StateField<DecorationSet> {
	return StateField.define<DecorationSet>({
		create: (state) => cardRows(state, plugin),
		update(value, tr) {
			const lp = (s: EditorState) => s.field(editorLivePreviewField, false);
			const refreshed = tr.effects.some((e) => e.is(refreshEffect));
			if (tr.docChanged || refreshed || lp(tr.startState) !== lp(tr.state)) return cardRows(tr.state, plugin);
			return value;
		},
		provide: (f) => EditorView.decorations.from(f),
	});
}

// ---------------------------------------------------------------- Line decorations

function lineClass(info: LineInfo): string | null {
	switch (info.kind) {
		case "task":
			return `dr-task dr-${info.state}` + (info.stale ? " dr-stale" : "");
		case "update":
		case "outcome":
		case "child":
			return `dr-child dr-${info.kind} dr-parent-${info.parentState}`;
		case "heading":
			return "dr-heading";
		default:
			return null;
	}
}

/** Whether the section under heading line `h` has a `[s]` task; standup mode dims headings without one. */
function sectionHasStandup(src: LineSource, h: number): boolean {
	const line = (i: number) => (Array.isArray(src) ? src[i] : (src as { line(i: number): string }).line(i));
	for (let i = h + 1; i < src.length; i++) {
		const text = line(i);
		if (HEADING_RE.test(text)) return false;
		const t = parseTaskLine(text);
		if (t && t.indent === "" && t.state === "standup_yesterday") return true;
	}
	return false;
}

function build(view: EditorView, plugin: DailyRolloverPlugin): DecorationSet {
	const file = view.state.field(editorInfoField, false)?.file;
	if (!plugin.dailyNotes.isDailyNote(file)) return Decoration.none;
	const livePreview = view.state.field(editorLivePreviewField, false) ?? false;
	const doc = view.state.doc;
	const src = docLines(doc);
	const sel = view.state.selection;
	const decos: Range<Decoration>[] = [];

	for (const { from, to } of view.visibleRanges) {
		const first = doc.lineAt(from).number - 1;
		const last = doc.lineAt(to).number - 1;
		const infos = classifyLines(src, first, last, plugin.settings.staleThreshold);

		for (const b of taskBlocks(infos)) {
			const closed = !(livePreview && endsWithRow(b));
			for (let i = b.first; i <= b.last; i++) {
				const pos = (i === b.first ? " dr-card-first" : "") + (i === b.last && closed ? " dr-card-last" : "");
				decos.push(Decoration.line({ class: cardClass(b) + pos }).range(doc.line(i + 1).from));
			}
		}

		for (const info of infos) {
			const line = doc.line(info.line + 1);
			let cls = lineClass(info);
			if (!cls) continue;
			if (info.kind === "heading" && !sectionHasStandup(src, info.line)) cls += " dr-heading-no-standup";
			decos.push(Decoration.line({ class: cls }).range(line.from));
			const cursorOnLine = sel.ranges.some((r) => r.to >= line.from && r.from <= line.to);
			if (livePreview && info.kind === "heading" && !cursorOnLine) {
				const marks = /^#+/.exec(line.text)![0];
				if (marks.length === 2) decos.push(Decoration.widget({ widget: new HeadingMarkWidget(marks), side: -1 }).range(line.from));
			}

			if (info.counter) {
				const cFrom = line.from + info.counter.from;
				const cTo = line.from + info.counter.to;
				if (livePreview && !cursorOnLine) {
					decos.push(Decoration.widget({ widget: new LockedWidget(), side: -1 }).range(cFrom));
					decos.push(Decoration.replace({ widget: new CounterWidget(info.counter.n, !!info.stale) }).range(cFrom, cTo));
				} else {
					decos.push(Decoration.mark({ class: "dr-counter-raw" + (info.stale ? " is-stale" : "") }).range(cFrom, cTo));
				}
			}
			if (livePreview && info.kind === "task" && info.state === "standup_yesterday") {
				decos.push(Decoration.widget({ widget: new StandupWidget(), side: 1 }).range(line.to));
			}
			if (info.kind === "update" || info.kind === "outcome") {
				const d = CHILD_DATE_RE.exec(line.text);
				if (d) {
					const dFrom = line.from + d[1].length;
					const dTo = dFrom + d[2].length;
					const label = livePreview && !cursorOnLine ? shortDate(d[2], plugin.settings.appendDateFormat) : null;
					if (label) decos.push(Decoration.replace({ widget: new DateWidget(label, d[2]) }).range(dFrom, dTo));
					else decos.push(Decoration.mark({ class: "dr-child-date" }).range(dFrom, dTo));
				}
			}
			if (info.tag) {
				const tFrom = line.from + info.tag.from;
				const tTo = line.from + info.tag.to;
				if (livePreview && !cursorOnLine) {
					// Obsidian renders "[Outcome]" as a link with its own decorations, which split a mark into several
					// pills and swallow a replace widget. So hide the raw tag with a mark and put the pill in front of it.
					decos.push(Decoration.widget({ widget: new OutcomeWidget(!!info.cancelled), side: -1 }).range(tFrom));
					decos.push(Decoration.mark({ class: "dr-outcome-hidden" }).range(tFrom, tTo));
				} else {
					decos.push(Decoration.mark({ class: "dr-outcome-raw" + (info.cancelled ? " is-cancelled" : "") }).range(tFrom, tTo));
				}
			}

		}
	}
	return Decoration.set(decos, true);
}

let lastWarning = 0;
let lastLockNotice = 0;

/** Rejects user edits that change update or outcome lines (see `breaksLockedLines`). */
function updateLock(plugin: DailyRolloverPlugin): Extension {
	return EditorState.transactionFilter.of((tr) => {
		if (!isLockableEdit(tr)) return tr;
		if (!plugin.dailyNotes.isDailyNote(tr.startState.field(editorInfoField, false)?.file)) return tr;
		if (!breaksLockedLines(tr, plugin.settings.staleThreshold)) return tr;
		if (Date.now() - lastLockNotice > 3000) {
			lastLockNotice = Date.now();
			new Notice("Updates can't be edited. Add a new update instead.");
		}
		return [];
	});
}

function warnOnRolledDeletion(update: ViewUpdate, plugin: DailyRolloverPlugin): void {
	if (!plugin.settings.warnOnRolledDeletion || !update.docChanged) return;
	const isUserDeletion = (tr: (typeof update.transactions)[number]) =>
		!tr.isUserEvent("input.daily-rollover") && (tr.isUserEvent("delete") || tr.isUserEvent("input") || tr.isUserEvent("cut"));
	if (!update.transactions.some(isUserDeletion)) return;
	if (!plugin.dailyNotes.isDailyNote(update.state.field(editorInfoField, false)?.file)) return;
	const threshold = plugin.settings.staleThreshold;
	const countRolled = (doc: typeof update.state.doc, from: number, to: number) => {
		const a = doc.lineAt(from).number - 1;
		const b = doc.lineAt(to).number - 1;
		return classifyLines(docLines(doc), a, b, threshold).filter((i) => i.kind === "task" && i.state === "rolled").length;
	};
	let lost = false;
	update.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
		if (fromA === toA) return;
		if (countRolled(update.startState.doc, fromA, toA) > countRolled(update.state.doc, fromB, toB)) lost = true;
	});
	if (lost && Date.now() - lastWarning > 3000) {
		lastWarning = Date.now();
		new Notice("Rolled task deleted. Consider closing or cancelling it instead, to keep its history.");
	}
}

export function dailyRolloverExtension(plugin: DailyRolloverPlugin): Extension {
	const lines = ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			constructor(view: EditorView) {
				this.decorations = build(view, plugin);
			}
			update(update: ViewUpdate) {
				warnOnRolledDeletion(update, plugin);
				const refreshed = update.transactions.some((tr) => tr.effects.some((e) => e.is(refreshEffect)));
				if (
					update.docChanged ||
					update.viewportChanged ||
					update.selectionSet ||
					refreshed ||
					update.startState.field(editorLivePreviewField, false) !== update.state.field(editorLivePreviewField, false)
				) {
					this.decorations = build(update.view, plugin);
				}
			}
		},
		{ decorations: (v) => v.decorations },
	);
	return [lines, cardRowsField(plugin), updateLock(plugin)];
}
