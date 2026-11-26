import { App, TFile, moment, normalizePath } from "obsidian";
import { pickPrevious } from "./markdown";
import type { DailyRolloverSettings } from "./settings";

const DEFAULT_FORMAT = "YYYY-MM-DD";

interface CoreDailyNotesOptions {
	folder?: string;
	format?: string;
}

/** Resolves which files are daily notes and their dates. */
export class DailyNotes {
	constructor(
		private app: App,
		private settings: () => DailyRolloverSettings,
	) {}

	/** Folder and format from the core Daily Notes plugin (internal API, guarded). */
	coreConfig(): { folder: string; format: string } {
		let opts: CoreDailyNotesOptions = {};
		try {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const internal = (this.app as any).internalPlugins;
			const plugin = internal?.getPluginById?.("daily-notes") ?? internal?.plugins?.["daily-notes"];
			opts = plugin?.instance?.options ?? {};
		} catch {
			opts = {};
		}
		return { folder: cleanFolder(opts.folder ?? ""), format: opts.format?.trim() || DEFAULT_FORMAT };
	}

	folder(): string {
		const s = this.settings();
		return s.dailyNotesFolder ? cleanFolder(s.dailyNotesFolder) : this.coreConfig().folder;
	}

	format(): string {
		return this.settings().dailyNotesFormat || this.coreConfig().format;
	}

	/** The note's date, or null when the file is not a daily note. */
	dateOf(file: TFile | null | undefined): moment.Moment | null {
		if (!file || file.extension !== "md") return null;
		const folder = this.folder();
		let rel = file.path;
		if (folder) {
			if (!rel.startsWith(folder + "/")) return null;
			rel = rel.slice(folder.length + 1);
		}
		rel = rel.slice(0, -".md".length);
		const m = moment(rel, this.format(), true);
		return m.isValid() ? m : null;
	}

	isDailyNote(file: TFile | null | undefined): boolean {
		return this.dateOf(file) !== null;
	}

	/** The most recent daily note strictly before `file` (gaps such as weekends are skipped). */
	previous(file: TFile): TFile | null {
		const current = this.dateOf(file);
		if (!current) return null;
		const items: { date: number; item: TFile }[] = [];
		for (const f of this.app.vault.getMarkdownFiles()) {
			const d = this.dateOf(f);
			if (d) items.push({ date: d.valueOf(), item: f });
		}
		return pickPrevious(items, current.valueOf());
	}
}

function cleanFolder(folder: string): string {
	const f = normalizePath(folder.trim());
	return f === "/" || f === "." ? "" : f.replace(/^\/+|\/+$/g, "");
}
