import { MarkdownView, setIcon } from "obsidian";
import { classifyLines, hasRolledItems } from "../markdown";
import type DailyRolloverPlugin from "../main";

export const STANDUP_CLASS = "daily-rollover-standup-mode";
const BAR_CLASS = "daily-rollover-bar";
const FOOTER_CLASS = "daily-rollover-footer";

/** Keeps a slim action bar on every Markdown view that shows a daily note. */
export class ActionBars {
	constructor(private plugin: DailyRolloverPlugin) {}

	refreshAll(): void {
		this.plugin.app.workspace.getLeavesOfType("markdown").forEach((leaf) => {
			if (leaf.view instanceof MarkdownView) this.refresh(leaf.view);
		});
	}

	removeAll(): void {
		document.querySelectorAll(`.${BAR_CLASS}, .${FOOTER_CLASS}`).forEach((el) => el.remove());
		document.querySelectorAll(`.${STANDUP_CLASS}`).forEach((el) => el.removeClass(STANDUP_CLASS));
	}

	refresh(view: MarkdownView): void {
		const daily = this.plugin.dailyNotes.isDailyNote(view.file);
		let bar = view.contentEl.querySelector<HTMLElement>(`.${BAR_CLASS}`);
		let footer = view.contentEl.querySelector<HTMLElement>(`.${FOOTER_CLASS}`);
		view.contentEl.toggleClass(STANDUP_CLASS, daily && this.plugin.standupMode);
		if (!daily) {
			bar?.remove();
			footer?.remove();
			return;
		}
		if (!bar) bar = this.create(view);
		if (!footer) footer = createDiv({ cls: FOOTER_CLASS });
		this.place(view, bar, footer);

		const button = bar.querySelector<HTMLButtonElement>(".dr-rollover-button")!;
		const rolled = hasRolledItems(view.editor.getValue());
		button.disabled = rolled;
		button.title = rolled
			? 'This note already contains rolled-over items. Use "Force roll over" from the command palette to roll over again.'
			: "Roll over open tasks from the previous daily note";

		const toggle = bar.querySelector<HTMLElement>(".dr-standup-toggle")!;
		toggle.toggleClass("is-active", this.plugin.standupMode);
		toggle.setAttr("aria-pressed", String(this.plugin.standupMode));
		bar.toggleClass("is-standup", this.plugin.standupMode);

		this.fillFooter(footer, view.editor.getValue());
	}

	/** Legend of the card accents on the left, "N tasks · M standup" on the right. */
	private fillFooter(footer: HTMLElement, text: string): void {
		const threshold = this.plugin.settings.staleThreshold;
		footer.empty();
		const legend = footer.createDiv({ cls: "dr-legend" });
		const item = (cls: string, label: string) => {
			const el = legend.createSpan({ cls: "dr-legend-item" });
			el.createSpan({ cls: `dr-legend-swatch ${cls}` });
			el.appendText(label);
		};
		item("is-rolled", "Rolled (locked)");
		item("is-stale", `${threshold}d+ stale`);
		item("is-standup", "Standup (auto-purge)");
		footer.createSpan({ cls: "dr-summary", text: summary(text, threshold) });
	}

	private create(view: MarkdownView): HTMLElement {
		const bar = createDiv({ cls: BAR_CLASS });
		const button = bar.createEl("button", { cls: "dr-rollover-button" });
		setIcon(button.createSpan({ cls: "dr-icon" }), "redo-2");
		button.createSpan({ text: "Roll over" });
		button.addEventListener("click", () => {
			if (view.file) void this.plugin.rolloverInto(view.file, { force: false });
		});

		const toggle = bar.createEl("button", { cls: "dr-standup-toggle" });
		setIcon(toggle.createSpan({ cls: "dr-icon" }), "users");
		toggle.createSpan({ text: "Standup mode" });
		toggle.addEventListener("click", () => this.plugin.toggleStandupMode());

		const banner = bar.createDiv({ cls: "dr-standup-banner", attr: { role: "status" } });
		setIcon(banner.createSpan({ cls: "dr-icon" }), "eye");
		banner.createSpan({ text: "Standup mode: highlighting yesterday's results." });
		return bar;
	}

	/**
	 * The bar goes below the inline title and properties when present, else at the top of the view; the footer goes
	 * right after the note's content, else at the bottom of the view.
	 */
	private place(view: MarkdownView, bar: HTMLElement, footer: HTMLElement): void {
		const sizer = view.contentEl.querySelector<HTMLElement>(".markdown-source-view .cm-sizer");
		const content = sizer?.querySelector<HTMLElement>(":scope > .cm-contentContainer");
		if (sizer && content) {
			if (bar.nextElementSibling !== content) sizer.insertBefore(bar, content);
			if (content.nextElementSibling !== footer) content.after(footer);
		} else {
			if (bar.parentElement !== view.contentEl) view.contentEl.prepend(bar);
			if (footer.parentElement !== view.contentEl) view.contentEl.append(footer);
		}
	}
}

/** "N tasks · M standup", counting top-level tasks of the note. */
function summary(text: string, staleThreshold: number): string {
	const lines = text.split("\n");
	const tasks = classifyLines(lines, 0, lines.length - 1, staleThreshold).filter((i) => i.kind === "task");
	const standup = tasks.filter((t) => t.state === "standup_yesterday").length;
	const parts = [`${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`];
	if (standup) parts.push(`${standup} standup`);
	return parts.join(" · ");
}
