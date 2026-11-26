import { App, PluginSettingTab, Setting } from "obsidian";
import type DailyRolloverPlugin from "./main";

export interface DailyRolloverSettings {
	dailyNotesFolder: string; // "" = auto-detect from core Daily Notes plugin
	dailyNotesFormat: string; // "" = auto-detect from core Daily Notes plugin
	appendDateFormat: string;
	staleThreshold: number;
	pruneEmptySections: boolean;
	autoRollover: boolean;
	promptOutcomeOnClose: boolean;
	warnOnRolledDeletion: boolean;
	lockUpdates: boolean;
}

export const DEFAULT_SETTINGS: DailyRolloverSettings = {
	dailyNotesFolder: "",
	dailyNotesFormat: "",
	appendDateFormat: "YYYY-MM-DD",
	staleThreshold: 3,
	pruneEmptySections: true,
	autoRollover: false,
	promptOutcomeOnClose: true,
	warnOnRolledDeletion: false,
	lockUpdates: true,
};

export class DailyRolloverSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: DailyRolloverPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		const s = this.plugin.settings;
		const save = () => this.plugin.saveSettings();
		const detected = this.plugin.dailyNotes.coreConfig();

		new Setting(containerEl)
			.setName("Daily notes folder")
			.setDesc(`Leave empty to use the core Daily Notes setting (currently "${detected.folder || "/"}").`)
			.addText((t) =>
				t.setPlaceholder(detected.folder || "/").setValue(s.dailyNotesFolder).onChange(async (v) => {
					s.dailyNotesFolder = v.trim();
					await save();
				}),
			);

		new Setting(containerEl)
			.setName("Daily note filename format")
			.setDesc(`Moment.js format of daily note names. Leave empty to use the core Daily Notes setting (currently "${detected.format}").`)
			.addText((t) =>
				t.setPlaceholder(detected.format).setValue(s.dailyNotesFormat).onChange(async (v) => {
					s.dailyNotesFormat = v.trim();
					await save();
				}),
			);

		new Setting(containerEl)
			.setName("Date format for appends")
			.setDesc("Moment.js format used in update and outcome lines.")
			.addText((t) =>
				t.setPlaceholder("YYYY-MM-DD").setValue(s.appendDateFormat).onChange(async (v) => {
					s.appendDateFormat = v.trim() || DEFAULT_SETTINGS.appendDateFormat;
					await save();
				}),
			);

		new Setting(containerEl)
			.setName("Stale task threshold (days)")
			.setDesc("Rolled tasks at or above this counter are highlighted as stale.")
			.addText((t) => {
				t.inputEl.type = "number";
				t.inputEl.min = "1";
				t.setValue(String(s.staleThreshold)).onChange(async (v) => {
					const n = parseInt(v, 10);
					if (Number.isFinite(n) && n > 0) {
						s.staleThreshold = n;
						await save();
					}
				});
			});

		new Setting(containerEl)
			.setName("Prune empty project headers")
			.setDesc("Omit H2 projects that have no tasks left after rollover.")
			.addToggle((t) =>
				t.setValue(s.pruneEmptySections).onChange(async (v) => {
					s.pruneEmptySections = v;
					await save();
				}),
			);

		new Setting(containerEl)
			.setName("Auto-rollover on new daily note")
			.setDesc("Roll over automatically when a new, empty daily note is created.")
			.addToggle((t) =>
				t.setValue(s.autoRollover).onChange(async (v) => {
					s.autoRollover = v;
					await save();
				}),
			);

		new Setting(containerEl)
			.setName("Prompt for outcome on close")
			.setDesc("Checking off an open task opens the outcome prompt. When off, the checkbox toggles directly; the command still works.")
			.addToggle((t) =>
				t.setValue(s.promptOutcomeOnClose).onChange(async (v) => {
					s.promptOutcomeOnClose = v;
					await save();
				}),
			);

		new Setting(containerEl)
			.setName("Warn on rolled task deletion")
			.setDesc("Show a notice when a rolled task line is deleted, suggesting to close or cancel it instead.")
			.addToggle((t) =>
				t.setValue(s.warnOnRolledDeletion).onChange(async (v) => {
					s.warnOnRolledDeletion = v;
					await save();
				}),
			);

		new Setting(containerEl)
			.setName("Lock updates")
			.setDesc("Update and outcome lines can't be edited or deleted on their own. Add updates with the Append update button.")
			.addToggle((t) =>
				t.setValue(s.lockUpdates).onChange(async (v) => {
					s.lockUpdates = v;
					await save();
				}),
			);
	}
}
