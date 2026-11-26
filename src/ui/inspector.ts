import { ItemView, MarkdownView, type TFile, type WorkspaceLeaf } from "obsidian";
import { type TaskLine, parseNote, stripCounter } from "../markdown";
import type DailyRolloverPlugin from "../main";

export const INSPECTOR_VIEW = "daily-rollover-inspector";

/** Right-sidebar view: stale tasks and the next purge preview for the active daily note. */
export class InspectorView extends ItemView {
	private file: TFile | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: DailyRolloverPlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return INSPECTOR_VIEW;
	}
	getDisplayText(): string {
		return "Rollover inspector";
	}
	getIcon(): string {
		return "list-checks";
	}

	async onOpen(): Promise<void> {
		this.contentEl.addClass("daily-rollover-inspector");
		await this.refresh();
	}

	async refresh(): Promise<void> {
		const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
		// Keep showing the last daily note while the sidebar itself has focus.
		if (view?.file && this.plugin.dailyNotes.isDailyNote(view.file)) this.file = view.file;
		else if (view) this.file = null;

		const el = this.contentEl;
		el.empty();
		if (!this.file) {
			el.createDiv({ cls: "dr-inspector-empty", text: "Open a daily note to inspect it." });
			return;
		}
		const open = this.plugin.app.workspace
			.getLeavesOfType("markdown")
			.map((l) => l.view)
			.find((v): v is MarkdownView => v instanceof MarkdownView && v.file === this.file);
		const text = open ? open.editor.getValue() : await this.plugin.app.vault.cachedRead(this.file);
		const tasks = parseNote(text).sections.flatMap((s) => s.tasks.map((t) => ({ ...t, project: s.heading })));
		const threshold = this.plugin.settings.staleThreshold;

		const stale = tasks
			.filter((t) => t.task.state === "rolled" && (t.task.counter ?? 0) >= threshold)
			.sort((a, b) => (b.task.counter ?? 0) - (a.task.counter ?? 0));
		const purge = tasks.filter((t) => t.task.state === "standup_yesterday");

		this.section(el, `Stale tasks (${stale.length})`, stale, true, "No stale tasks.");
		this.section(el, `Next purge preview (${purge.length})`, purge, false, "Nothing will be purged.");
	}

	private section(
		parent: HTMLElement,
		title: string,
		items: { line: number; task: TaskLine; project: string | null }[],
		showCounter: boolean,
		empty: string,
	): void {
		const details = parent.createEl("details", { cls: "dr-inspector-section" });
		details.open = true;
		details.createEl("summary", { text: title });
		if (items.length === 0) {
			details.createDiv({ cls: "dr-inspector-empty", text: empty });
			return;
		}
		const list = details.createEl("ul");
		for (const item of items) {
			const li = list.createEl("li", { cls: "dr-inspector-item" });
			li.createSpan({ cls: "dr-inspector-text", text: stripCounter(item.task.text) });
			if (showCounter) li.createSpan({ cls: "dr-pill dr-counter-pill is-stale", text: `${item.task.counter}d` });
			if (item.project) li.createDiv({ cls: "dr-inspector-project", text: item.project });
			li.addEventListener("click", () => void this.reveal(item.line));
		}
	}

	private async reveal(line: number): Promise<void> {
		if (!this.file) return;
		const leaf = this.plugin.app.workspace.getLeavesOfType("markdown").find((l) => l.view instanceof MarkdownView && l.view.file === this.file);
		const target = leaf ?? this.plugin.app.workspace.getLeaf(false);
		if (!leaf) await target.openFile(this.file);
		this.plugin.app.workspace.setActiveLeaf(target, { focus: true });
		const view = target.view;
		if (view instanceof MarkdownView) {
			view.editor.setCursor({ line, ch: 0 });
			view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
		}
	}
}
