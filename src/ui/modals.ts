import { App, Modal, Setting } from "obsidian";
import type { CloseStatus } from "../markdown";

export interface OutcomeResult {
	status: CloseStatus;
	outcome: string;
}

/**
 * Keyboard-first close prompt.
 * Enter: close with selected status (+ outcome line if text). Esc: close without outcome.
 * Tab: toggle Completed/Cancelled. Clicking outside / the X aborts without changes.
 */
export class OutcomeModal extends Modal {
	private status: CloseStatus = "x";
	private settled = false;
	private pills: Record<CloseStatus, HTMLElement> = {} as Record<CloseStatus, HTMLElement>;

	constructor(
		app: App,
		private taskText: string,
		private onDone: (result: OutcomeResult | null) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("daily-rollover-outcome-modal");
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createDiv({ cls: "dr-outcome-task", text: this.taskText });

		const pills = contentEl.createDiv({ cls: "dr-resolution-pills" });
		const mk = (status: CloseStatus, label: string) => {
			const el = pills.createEl("button", { cls: "dr-resolution-pill", text: label });
			el.setAttr("type", "button");
			el.addEventListener("click", () => {
				this.select(status);
				input.focus();
			});
			this.pills[status] = el;
		};
		mk("x", "Completed");
		mk("-", "Cancelled");

		const input = contentEl.createEl("input", {
			cls: "dr-outcome-input",
			attr: { type: "text", placeholder: "Outcome / resolution (optional)...", enterkeyhint: "done" },
		});
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && !e.isComposing) {
				e.preventDefault();
				this.finish({ status: this.status, outcome: input.value });
			} else if (e.key === "Tab") {
				e.preventDefault();
				this.select(this.status === "x" ? "-" : "x");
			}
		});
		this.scope.register([], "Escape", () => {
			this.finish({ status: this.status, outcome: "" });
			return false;
		});

		contentEl.createDiv({
			cls: "dr-outcome-hint",
			text: "Enter to save · Esc to close without outcome · Tab to switch",
		});

		this.select("x");
		window.setTimeout(() => input.focus(), 0);
	}

	private select(status: CloseStatus): void {
		this.status = status;
		for (const [s, el] of Object.entries(this.pills)) el.toggleClass("is-active", s === status);
	}

	private finish(result: OutcomeResult): void {
		if (this.settled) return;
		this.settled = true;
		this.close();
		this.onDone(result);
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.settled) {
			this.settled = true;
			this.onDone(null);
		}
	}
}

export function openOutcomeModal(app: App, taskText: string): Promise<OutcomeResult | null> {
	return new Promise((resolve) => new OutcomeModal(app, taskText, resolve).open());
}

/** Prompt for the text of a new update. Enter saves; Esc, clicking outside or an empty text adds nothing. */
export class UpdateModal extends Modal {
	private settled = false;

	constructor(
		app: App,
		private taskText: string,
		private onDone: (text: string | null) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.modalEl.addClass("daily-rollover-outcome-modal");
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createDiv({ cls: "dr-outcome-task", text: this.taskText });
		const input = contentEl.createEl("input", {
			cls: "dr-outcome-input",
			attr: { type: "text", placeholder: "What happened today?", enterkeyhint: "done" },
		});
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && !e.isComposing) {
				e.preventDefault();
				this.finish(input.value.trim() || null);
			}
		});
		contentEl.createDiv({ cls: "dr-outcome-hint", text: "Enter to add · Esc to cancel · Updates can't be edited afterwards" });
		window.setTimeout(() => input.focus(), 0);
	}

	private finish(text: string | null): void {
		if (this.settled) return;
		this.settled = true;
		this.close();
		this.onDone(text);
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.settled) {
			this.settled = true;
			this.onDone(null);
		}
	}
}

export function openUpdateModal(app: App, taskText: string): Promise<string | null> {
	return new Promise((resolve) => new UpdateModal(app, taskText, resolve).open());
}

export class ConfirmModal extends Modal {
	private answered = false;

	constructor(
		app: App,
		private title: string,
		private message: string,
		private confirmLabel: string,
		private onAnswer: (ok: boolean) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText(this.title);
		this.contentEl.createEl("p", { text: this.message });
		new Setting(this.contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.answer(false)))
			.addButton((b) =>
				b
					.setButtonText(this.confirmLabel)
					.setCta()
					.onClick(() => this.answer(true)),
			);
	}

	private answer(ok: boolean): void {
		this.answered = true;
		this.close();
		this.onAnswer(ok);
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.answered) this.onAnswer(false);
	}
}

export function confirm(app: App, title: string, message: string, confirmLabel: string): Promise<boolean> {
	return new Promise((resolve) => new ConfirmModal(app, title, message, confirmLabel, resolve).open());
}
