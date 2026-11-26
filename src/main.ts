import { EditorView } from "@codemirror/view";
import { MarkdownView, Notice, Plugin, TFile, debounce, editorInfoField, moment } from "obsidian";
import { DailyNotes } from "./dailyNotes";
import { applyBlockEdit, applyText, cmOf, docArray } from "./editor/cm";
import { dailyRolloverExtension, refreshEffect } from "./editor/extension";
import {
	addUpdateEdit,
	closeTaskEdit,
	hasContent,
	hasRolledItems,
	hasTasks,
	mergeInto,
	owningTaskLine,
	parseTaskLine,
	rollover,
	stripCounter,
} from "./markdown";
import { DEFAULT_SETTINGS, type DailyRolloverSettings, DailyRolloverSettingTab } from "./settings";
import { ActionBars } from "./ui/actionBar";
import { INSPECTOR_VIEW, InspectorView } from "./ui/inspector";
import { confirm, openOutcomeModal, openUpdateModal } from "./ui/modals";

export default class DailyRolloverPlugin extends Plugin {
	settings: DailyRolloverSettings = { ...DEFAULT_SETTINGS };
	dailyNotes!: DailyNotes;
	standupMode = false;
	private bars!: ActionBars;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.dailyNotes = new DailyNotes(this.app, () => this.settings);
		this.bars = new ActionBars(this);

		this.addSettingTab(new DailyRolloverSettingTab(this.app, this));
		this.registerEditorExtension(dailyRolloverExtension(this));
		this.registerView(INSPECTOR_VIEW, (leaf) => new InspectorView(leaf, this));
		this.registerCommands();
		this.registerCheckboxInterception();

		const refreshUi = debounce(() => this.refreshUi(), 300, true);
		this.registerEvent(this.app.workspace.on("file-open", () => this.refreshUi()));
		this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.refreshUi()));
		this.registerEvent(this.app.workspace.on("layout-change", () => this.refreshUi()));
		this.registerEvent(this.app.workspace.on("editor-change", refreshUi));

		this.app.workspace.onLayoutReady(() => {
			this.refreshUi();
			this.registerEvent(
				this.app.vault.on("create", (file) => {
					if (file instanceof TFile) this.maybeAutoRollover(file);
				}),
			);
		});
	}

	onunload(): void {
		this.bars.removeAll();
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.refreshEditors();
		this.refreshUi();
	}

	// ------------------------------------------------------------------ UI refresh

	private refreshUi(): void {
		this.bars.refreshAll();
		this.app.workspace.getLeavesOfType(INSPECTOR_VIEW).forEach((leaf) => {
			if (leaf.view instanceof InspectorView) void leaf.view.refresh();
		});
	}

	private refreshEditors(): void {
		this.app.workspace.getLeavesOfType("markdown").forEach((leaf) => {
			const cm = leaf.view instanceof MarkdownView ? cmOf(leaf.view) : null;
			cm?.dispatch({ effects: refreshEffect.of(null) });
		});
	}

	toggleStandupMode(): void {
		this.standupMode = !this.standupMode;
		this.bars.refreshAll();
	}

	private today(): string {
		return moment().format(this.settings.appendDateFormat);
	}

	// ------------------------------------------------------------------ Rollover

	/** Roll over open tasks from the previous daily note into `file`. */
	async rolloverInto(file: TFile, opts: { force: boolean; silent?: boolean }): Promise<void> {
		if (!this.dailyNotes.isDailyNote(file)) {
			if (!opts.silent) new Notice("Daily Rollover: this is not a daily note.");
			return;
		}
		const source = this.dailyNotes.previous(file);
		if (!source) {
			if (!opts.silent) new Notice("Daily Rollover: no earlier daily note found.");
			return;
		}

		const view = this.openViewFor(file);
		const cm = view ? cmOf(view) : null;
		const current = cm ? cm.state.doc.toString() : await this.app.vault.read(file);

		if (!opts.force && hasRolledItems(current)) {
			new Notice('Daily Rollover: this note already has rolled-over items. Use "Force roll over" to roll over again.');
			return;
		}

		const rolled = rollover(await this.app.vault.read(source), { pruneEmptySections: this.settings.pruneEmptySections });
		const total = rolled.reduce((n, s) => n + s.blocks.length, 0);
		if (total === 0) {
			if (!opts.silent) new Notice(`Daily Rollover: nothing to roll over from ${source.basename}.`);
			return;
		}

		if (!opts.silent && hasContent(current)) {
			const ok = await confirm(
				this.app,
				"Merge rollover into this note?",
				`This note already has content. ${total} task(s) from ${source.basename} will be appended to their matching project sections; tasks already present are skipped.`,
				"Merge",
			);
			if (!ok) return;
		}

		let result = { added: 0, skipped: 0 };
		if (cm) {
			const merged = mergeInto(cm.state.doc.toString(), rolled);
			applyText(cm, merged.text);
			result = merged;
		} else {
			await this.app.vault.process(file, (text) => {
				const merged = mergeInto(text, rolled);
				result = merged;
				return merged.text;
			});
		}
		const skipped = result.skipped ? ` (${result.skipped} already present)` : "";
		new Notice(`Rolled over ${result.added} task(s) from ${source.basename}${skipped}.`);
		this.refreshUi();
	}

	private maybeAutoRollover(file: TFile): void {
		if (!this.settings.autoRollover || !this.dailyNotes.isDailyNote(file)) return;
		// Give the core Daily Notes plugin time to apply its template.
		// A template may add headings or text, but a brand-new note has no tasks yet.
		const timer = window.setTimeout(async () => {
			const text = await this.app.vault.read(file);
			if (hasTasks(text)) return;
			await this.rolloverInto(file, { force: false, silent: true });
		}, 1000);
		this.register(() => window.clearTimeout(timer));
	}

	private openViewFor(file: TFile): MarkdownView | null {
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			if (leaf.view instanceof MarkdownView && leaf.view.file === file) return leaf.view;
		}
		return null;
	}

	// ------------------------------------------------------------------ Closing tasks

	/** Prompt for resolution + outcome and close the top-level task at `taskLine` (0-based). */
	async closeTask(cm: EditorView, taskLine: number): Promise<void> {
		const original = cm.state.doc.line(taskLine + 1).text;
		const task = parseTaskLine(original);
		if (!task) return;
		const result = await openOutcomeModal(this.app, stripCounter(task.text));
		if (!result) return;
		// The document may have changed while the prompt was open: only apply if the task line is intact.
		const lines = docArray(cm.state.doc);
		if (lines[taskLine] !== original) {
			new Notice("Daily Rollover: the task changed while the prompt was open; nothing was closed.");
			return;
		}
		applyBlockEdit(cm, closeTaskEdit(lines, taskLine, result.status, result.outcome, this.today()));
	}

	/** Prompt for an update and append it, dated today, under the top-level task at `taskLine` (0-based). */
	async addUpdate(cm: EditorView, taskLine: number): Promise<void> {
		const original = cm.state.doc.line(taskLine + 1).text;
		const task = parseTaskLine(original);
		if (!task) return;
		const text = await openUpdateModal(this.app, stripCounter(task.text));
		if (!text) return;
		const lines = docArray(cm.state.doc);
		if (lines[taskLine] !== original) {
			new Notice("Daily Rollover: the task changed while the prompt was open; no update was added.");
			return;
		}
		applyBlockEdit(cm, addUpdateEdit(lines, taskLine, this.today(), text));
	}

	private isOpenTask(text: string): boolean {
		const t = parseTaskLine(text);
		return !!t && t.indent === "" && (t.state === "new" || t.state === "rolled");
	}

	/**
	 * Live Preview renders tasks as <input class="task-list-item-checkbox">. Intercept clicks on open
	 * tasks in daily notes (capture phase, before Obsidian toggles them) and show the outcome prompt.
	 * Each pop-out window has its own document, so the listeners go on every window's document.
	 */
	private registerCheckboxInterception(): void {
		const unhooks = new Map<Document, () => void>();
		const hook = (doc: Document) => {
			if (!unhooks.has(doc)) unhooks.set(doc, this.interceptCheckboxesIn(doc));
		};
		const unhook = (doc: Document) => {
			unhooks.get(doc)?.();
			unhooks.delete(doc);
		};
		this.register(() => [...unhooks.keys()].forEach(unhook));
		hook(document);
		this.registerEvent(this.app.workspace.on("window-open", (win) => hook(win.doc)));
		this.registerEvent(this.app.workspace.on("window-close", (win) => unhook(win.doc)));
		// Pop-outs restored with the workspace may already be open by the time the layout is ready.
		this.app.workspace.onLayoutReady(() => this.app.workspace.iterateAllLeaves((leaf) => hook(leaf.getContainer().doc)));
	}

	/** Listen for checkbox clicks in `doc`; returns a function that removes the listeners. */
	private interceptCheckboxesIn(doc: Document): () => void {
		const target = (evt: Event): { cm: EditorView; line: number } | null => {
			if (!this.settings.promptOutcomeOnClose) return null;
			const el = evt.target as Node | null;
			// instanceOf, not instanceof: elements in a pop-out window come from that window's constructors.
			if (!el?.instanceOf(HTMLInputElement) || !el.matches(".task-list-item-checkbox")) return null;
			const editorEl = el.closest<HTMLElement>(".cm-editor");
			const cm = editorEl ? EditorView.findFromDOM(editorEl) : null;
			if (!cm) return null;
			const file = cm.state.field(editorInfoField, false)?.file;
			if (!this.dailyNotes.isDailyNote(file)) return null;
			let pos: number;
			try {
				pos = cm.posAtDOM(el);
			} catch {
				return null;
			}
			const line = cm.state.doc.lineAt(pos);
			return this.isOpenTask(line.text) ? { cm, line: line.number - 1 } : null;
		};

		const swallow = (evt: Event) => {
			if (target(evt)) {
				evt.preventDefault();
				evt.stopImmediatePropagation();
			}
		};
		const click = (evt: MouseEvent) => {
			const t = target(evt);
			if (!t) return;
			evt.preventDefault();
			evt.stopImmediatePropagation();
			void this.closeTask(t.cm, t.line);
		};
		const listeners = [
			["mousedown", swallow],
			["pointerdown", swallow],
			["click", click],
		] as const;
		for (const [type, fn] of listeners) doc.addEventListener(type, fn as EventListener, { capture: true });
		return () => {
			for (const [type, fn] of listeners) doc.removeEventListener(type, fn as EventListener, { capture: true });
		};
	}

	// ------------------------------------------------------------------ Commands

	private activeDailyView(): MarkdownView | null {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		return view && this.dailyNotes.isDailyNote(view.file) ? view : null;
	}

	private registerCommands(): void {
		this.addCommand({
			id: "roll-over",
			name: "Roll over from previous note",
			checkCallback: (checking) => {
				const view = this.activeDailyView();
				if (!view?.file) return false;
				if (!checking) void this.rolloverInto(view.file, { force: false });
				return true;
			},
		});

		this.addCommand({
			id: "force-roll-over",
			name: "Force roll over from previous note",
			checkCallback: (checking) => {
				const view = this.activeDailyView();
				if (!view?.file) return false;
				if (!checking) void this.rolloverInto(view.file, { force: true });
				return true;
			},
		});

		this.addCommand({
			id: "close-task-with-outcome",
			name: "Close task with outcome",
			editorCheckCallback: (checking, editor, ctx) => {
				if (!(ctx instanceof MarkdownView) || !this.dailyNotes.isDailyNote(ctx.file)) return false;
				const cm = cmOf(ctx);
				if (!cm) return false;
				const lines = docArray(cm.state.doc);
				const taskLine = owningTaskLine(lines, editor.getCursor().line);
				if (taskLine === null || !this.isOpenTask(lines[taskLine])) return false;
				if (!checking) void this.closeTask(cm, taskLine);
				return true;
			},
		});

		this.addCommand({
			id: "add-update",
			name: "Add update to task",
			editorCheckCallback: (checking, editor, ctx) => {
				if (!(ctx instanceof MarkdownView) || !this.dailyNotes.isDailyNote(ctx.file)) return false;
				const cm = cmOf(ctx);
				if (!cm) return false;
				const lines = docArray(cm.state.doc);
				const taskLine = owningTaskLine(lines, editor.getCursor().line);
				if (taskLine === null || !this.isOpenTask(lines[taskLine])) return false;
				if (!checking) void this.addUpdate(cm, taskLine);
				return true;
			},
		});

		this.addCommand({
			id: "toggle-standup-mode",
			name: "Toggle standup mode",
			checkCallback: (checking) => {
				if (!this.activeDailyView()) return false;
				if (!checking) this.toggleStandupMode();
				return true;
			},
		});

		this.addCommand({
			id: "open-inspector",
			name: "Open rollover inspector",
			callback: () => void this.openInspector(),
		});
	}

	private async openInspector(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(INSPECTOR_VIEW)[0];
		if (existing) {
			await this.app.workspace.revealLeaf(existing);
			return;
		}
		const leaf = this.app.workspace.getRightLeaf(false);
		if (!leaf) return;
		await leaf.setViewState({ type: INSPECTOR_VIEW, active: true });
		await this.app.workspace.revealLeaf(leaf);
	}
}
