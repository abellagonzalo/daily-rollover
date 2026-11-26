import { MarkdownView, setIcon } from "obsidian";
import { hasRolledItems } from "../markdown";
import type DailyRolloverPlugin from "../main";

export const STANDUP_CLASS = "daily-rollover-standup-mode";
const BAR_CLASS = "daily-rollover-bar";

/** Keeps a slim action bar on every Markdown view that shows a daily note. */
export class ActionBars {
	constructor(private plugin: DailyRolloverPlugin) {}

	refreshAll(): void {
		this.plugin.app.workspace.getLeavesOfType("markdown").forEach((leaf) => {
			if (leaf.view instanceof MarkdownView) this.refresh(leaf.view);
		});
	}

	removeAll(): void {
		document.querySelectorAll(`.${BAR_CLASS}`).forEach((el) => el.remove());
		document.querySelectorAll(`.${STANDUP_CLASS}`).forEach((el) => el.removeClass(STANDUP_CLASS));
	}

	refresh(view: MarkdownView): void {
		const daily = this.plugin.dailyNotes.isDailyNote(view.file);
		let bar = view.contentEl.querySelector<HTMLElement>(`.${BAR_CLASS}`);
		view.contentEl.toggleClass(STANDUP_CLASS, daily && this.plugin.standupMode);
		if (!daily) {
			bar?.remove();
			return;
		}
		if (!bar) bar = this.create(view);
		this.place(view, bar);

		const button = bar.querySelector<HTMLButtonElement>(".dr-rollover-button")!;
		const rolled = hasRolledItems(view.editor.getValue());
		button.disabled = rolled;
		button.title = rolled
			? 'This note already contains rolled-over items. Use "Force roll over" from the command palette to roll over again.'
			: "Roll over open tasks from the previous daily note";

		const toggle = bar.querySelector<HTMLElement>(".dr-standup-toggle")!;
		toggle.toggleClass("is-active", this.plugin.standupMode);
		toggle.setAttr("aria-pressed", String(this.plugin.standupMode));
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
		return bar;
	}

	/** Below the inline title and properties when present, else at the top of the view. */
	private place(view: MarkdownView, bar: HTMLElement): void {
		const sizer = view.contentEl.querySelector<HTMLElement>(".markdown-source-view .cm-sizer");
		const content = sizer?.querySelector<HTMLElement>(":scope > .cm-contentContainer");
		if (sizer && content) {
			if (bar.nextElementSibling !== content) sizer.insertBefore(bar, content);
		} else if (bar.parentElement !== view.contentEl) {
			view.contentEl.prepend(bar);
		}
	}
}
