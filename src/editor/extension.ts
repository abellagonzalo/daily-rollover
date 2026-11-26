import { type Extension, type Range, StateEffect } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { Notice, editorInfoField, editorLivePreviewField, moment } from "obsidian";
import { type LineInfo, addUpdateEdit, classifyLines } from "../markdown";
import type DailyRolloverPlugin from "../main";
import { applyBlockEdit, docArray, docLines } from "./cm";

/** Dispatch to force decorations to recompute (e.g. after a settings change). */
export const refreshEffect = StateEffect.define<null>();

const STANDUP_TOOLTIP = "Will be automatically removed on next rollover.";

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
		const el = document.createElement("span");
		el.className = "dr-pill dr-counter-pill" + (this.stale ? " is-stale" : "");
		el.textContent = `${this.n}d`;
		el.title = this.stale ? `Rolled over ${this.n} times — stale` : `Rolled over ${this.n} times`;
		return el;
	}
}

class StandupWidget extends WidgetType {
	eq(): boolean {
		return true;
	}
	toDOM(): HTMLElement {
		const el = document.createElement("span");
		el.className = "dr-pill dr-standup-pill";
		el.textContent = "Standup";
		el.title = STANDUP_TOOLTIP;
		el.setAttribute("aria-label", STANDUP_TOOLTIP);
		return el;
	}
}

class UpdateButtonWidget extends WidgetType {
	constructor(private plugin: DailyRolloverPlugin) {
		super();
	}
	eq(): boolean {
		return true;
	}
	toDOM(view: EditorView): HTMLElement {
		const el = document.createElement("button");
		el.className = "dr-update-button";
		el.type = "button";
		el.textContent = "+ Update";
		el.title = "Append a dated update under this task";
		el.addEventListener("mousedown", (e) => e.preventDefault());
		el.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const taskLine = view.state.doc.lineAt(view.posAtDOM(el)).number - 1;
			const date = moment().format(this.plugin.settings.appendDateFormat);
			applyBlockEdit(view, addUpdateEdit(docArray(view.state.doc), taskLine, date));
		});
		return el;
	}
	ignoreEvent(): boolean {
		return true;
	}
}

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

function build(view: EditorView, plugin: DailyRolloverPlugin): DecorationSet {
	const file = view.state.field(editorInfoField, false)?.file;
	if (!plugin.dailyNotes.isDailyNote(file)) return Decoration.none;
	const livePreview = view.state.field(editorLivePreviewField, false) ?? false;
	const doc = view.state.doc;
	const src = docLines(doc);
	const sel = view.state.selection;
	const decos: Range<Decoration>[] = [];
	const updateWidget = new UpdateButtonWidget(plugin);

	for (const { from, to } of view.visibleRanges) {
		const first = doc.lineAt(from).number - 1;
		const last = doc.lineAt(to).number - 1;
		for (const info of classifyLines(src, first, last, plugin.settings.staleThreshold)) {
			const line = doc.line(info.line + 1);
			const cls = lineClass(info);
			if (!cls) continue;
			decos.push(Decoration.line({ class: cls }).range(line.from));
			const cursorOnLine = sel.ranges.some((r) => r.to >= line.from && r.from <= line.to);

			if (info.counter) {
				const cFrom = line.from + info.counter.from;
				const cTo = line.from + info.counter.to;
				if (livePreview && !cursorOnLine) {
					decos.push(Decoration.replace({ widget: new CounterWidget(info.counter.n, !!info.stale) }).range(cFrom, cTo));
				} else {
					decos.push(Decoration.mark({ class: "dr-counter-raw" + (info.stale ? " is-stale" : "") }).range(cFrom, cTo));
				}
			}
			if (livePreview && info.kind === "task" && info.state === "rolled") {
				decos.push(Decoration.widget({ widget: updateWidget, side: 1 }).range(line.to));
			}
			if (livePreview && info.kind === "task" && info.state === "standup_yesterday") {
				decos.push(Decoration.widget({ widget: new StandupWidget(), side: 1 }).range(line.to));
			}
			if (info.tag) {
				decos.push(
					Decoration.mark({ class: "dr-pill dr-outcome-pill" + (info.cancelled ? " is-cancelled" : "") }).range(
						line.from + info.tag.from,
						line.from + info.tag.to,
					),
				);
			}
		}
	}
	return Decoration.set(decos, true);
}

let lastWarning = 0;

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
	return ViewPlugin.fromClass(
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
}
