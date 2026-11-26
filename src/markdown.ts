// Pure Markdown model for the Rolling Daily Log. No Obsidian imports: unit-tested directly.

export type TaskState = "new" | "rolled" | "done_today" | "cancelled_today" | "standup_yesterday";

export interface TaskLine {
	indent: string;
	status: string; // the character inside [ ]
	text: string; // text after "] ", including any (Nd) counter
	counter: number | null; // N from a trailing (Nd), or null
	state: TaskState;
}

const TASK_RE = /^(\s*)[-*+] \[(.)\] ?(.*)$/;
const COUNTER_RE = /\s*\((\d+)d\)\s*$/;
const H2_RE = /^## +(.*?)\s*$/;
const HEADING_RE = /^(#{1,6}) /;
const OUTCOME_TAG = "[Outcome]";
// [s] doesn't record how a task was closed, so a cancelled outcome carries the marker itself.
const CANCELLED_MARK = "(cancelled)";
const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Groups: 1 indent, 2 date, 3 full tag, 4 cancelled marker (if any), 5 outcome text.
export const OUTCOME_RE = new RegExp(`^(\\s*)[-*+] (.+?) (${escapeRe(OUTCOME_TAG)}( ${escapeRe(CANCELLED_MARK)})?:)(.*)$`);

function outcomeTag(cancelled: boolean): string {
	return cancelled ? `${OUTCOME_TAG} ${CANCELLED_MARK}:` : `${OUTCOME_TAG}:`;
}

/** Add the cancelled marker to an unmarked [Outcome] line; other lines are returned unchanged. */
function markOutcomeCancelled(line: string): string {
	const o = OUTCOME_RE.exec(line);
	if (!o || o[4]) return line;
	const at = outcomeTagStart(line, o);
	return line.slice(0, at) + outcomeTag(true) + line.slice(at + o[3].length);
}

/** Char offset of the tag (group 3) within a line matched by OUTCOME_RE. */
function outcomeTagStart(line: string, o: RegExpExecArray): number {
	return o[1].length + line.slice(o[1].length).indexOf(o[3]);
}

export function stateOf(status: string, counter: number | null): TaskState {
	switch (status) {
		case "x":
		case "X":
			return "done_today";
		case "-":
			return "cancelled_today";
		case "s":
			return "standup_yesterday";
		default:
			return counter === null ? "new" : "rolled";
	}
}

export function parseTaskLine(line: string): TaskLine | null {
	const m = TASK_RE.exec(line);
	if (!m) return null;
	const [, indent, status, text] = m;
	const c = COUNTER_RE.exec(text);
	const counter = c ? parseInt(c[1], 10) : null;
	return { indent, status, text, counter, state: stateOf(status, counter) };
}

export function stripCounter(text: string): string {
	return text.replace(COUNTER_RE, "");
}

/** Text used to compare tasks for duplicates: no counter, trimmed, case-insensitive. */
export function taskKey(text: string): string {
	return stripCounter(text).trim().toLowerCase();
}

export function indentWidth(s: string): number {
	let w = 0;
	for (const ch of s) {
		if (ch === "\t") w += 4;
		else if (ch === " ") w += 1;
		else break;
	}
	return w;
}

function leadingWhitespace(line: string): string {
	return /^\s*/.exec(line)![0];
}

/**
 * Index of the last line belonging to the block that starts at `start`
 * (the line itself plus every following line indented deeper). Blank lines belong to the block
 * only when an indented line follows them; trailing blank lines are left out.
 */
export function blockEnd(lines: string[], start: number): number {
	const base = indentWidth(lines[start]);
	let end = start;
	for (let i = start + 1; i < lines.length; i++) {
		const l = lines[i];
		if (l.trim() === "") continue;
		if (indentWidth(l) <= base) break;
		end = i;
	}
	return end;
}

export interface TaskBlock {
	line: number; // index of the task line
	task: TaskLine;
	children: string[];
}

export interface Section {
	heading: string | null; // H2 text, or null for tasks before the first H2
	headingLine: number | null;
	tasks: TaskBlock[];
}

export interface ParsedNote {
	lines: string[];
	bodyStart: number; // first line after frontmatter
	sections: Section[];
}

export function frontmatterEnd(lines: string[]): number {
	if (lines[0] !== "---") return 0;
	for (let i = 1; i < lines.length; i++) {
		if (lines[i] === "---" || lines[i] === "...") return i + 1;
	}
	return 0; // unterminated: treat as no frontmatter
}

export function splitLines(text: string): string[] {
	return text.split(/\r?\n/);
}

/** Parse a note into H2 sections holding top-level task blocks. Never throws. */
export function parseNote(text: string): ParsedNote {
	const lines = splitLines(text);
	const bodyStart = frontmatterEnd(lines);
	const sections: Section[] = [];
	let current: Section = { heading: null, headingLine: null, tasks: [] };
	sections.push(current);
	let inFence = false;

	for (let i = bodyStart; i < lines.length; i++) {
		const line = lines[i];
		if (/^\s*(```|~~~)/.test(line)) {
			inFence = !inFence;
			continue;
		}
		if (inFence) continue;

		const h = HEADING_RE.exec(line);
		if (h) {
			if (h[1].length <= 2) {
				const h2 = H2_RE.exec(line);
				// An H1 closes the current project; tasks after it until the next H2 are headingless.
				current = h2
					? { heading: h2[1], headingLine: i, tasks: [] }
					: { heading: null, headingLine: null, tasks: [] };
				sections.push(current);
			}
			continue;
		}

		const task = parseTaskLine(line);
		if (task && task.indent === "") {
			const end = blockEnd(lines, i);
			current.tasks.push({ line: i, task, children: lines.slice(i + 1, end + 1) });
			i = end;
		}
	}
	return { lines, bodyStart, sections };
}

// ---------------------------------------------------------------- Rollover

export interface RolledSection {
	heading: string | null;
	blocks: string[][]; // each block: task line followed by its children
}

export interface RolloverOptions {
	pruneEmptySections: boolean;
}

export function transformTask(block: TaskBlock): string[] | null {
	const { task, children } = block;
	switch (task.state) {
		case "standup_yesterday":
			return null;
		case "done_today":
			return [`- [s] ${stripCounter(task.text)}`, ...children];
		case "cancelled_today":
			// [s] forgets that the task was cancelled, so its outcome lines must remember it.
			return [`- [s] ${stripCounter(task.text)}`, ...children.map(markOutcomeCancelled)];
		case "new":
		case "rolled": {
			const n = (task.counter ?? 0) + 1;
			const base = stripCounter(task.text);
			return [`- [${task.status}] ${base}${base ? " " : ""}(${n}d)`, ...children];
		}
	}
}

/** Apply the rollover state machine to a source note. */
export function rollover(sourceText: string, opts: RolloverOptions): RolledSection[] {
	const parsed = parseNote(sourceText);
	const out: RolledSection[] = [];
	for (const section of parsed.sections) {
		// A project without tasks (only a heading, or free text) never rolls over, whatever the prune setting.
		if (section.tasks.length === 0) continue;
		const blocks = section.tasks.map(transformTask).filter((b): b is string[] => b !== null);
		if (blocks.length === 0) {
			if (section.heading === null || opts.pruneEmptySections) continue;
		}
		const existing = out.find((s) => s.heading === section.heading);
		if (existing) existing.blocks.push(...blocks);
		else out.push({ heading: section.heading, blocks });
	}
	return out;
}

/** True when the note holds anything beyond frontmatter, headings and blank lines. */
export function hasContent(text: string): boolean {
	const lines = splitLines(text);
	for (let i = frontmatterEnd(lines); i < lines.length; i++) {
		const l = lines[i].trim();
		if (l === "" || HEADING_RE.test(l)) continue;
		return true;
	}
	return false;
}

/** True when the note has at least one top-level task. */
export function hasTasks(text: string): boolean {
	return parseNote(text).sections.some((s) => s.tasks.length > 0);
}

/** True when the note already contains rolled-over items: a (Nd) task or a [s] task. */
export function hasRolledItems(text: string): boolean {
	for (const s of parseNote(text).sections) {
		for (const t of s.tasks) {
			if (t.task.state === "rolled" || t.task.state === "standup_yesterday") return true;
		}
	}
	return false;
}

function trimTrailingBlank(lines: string[], from: number, to: number): number {
	// returns index of last non-blank line in [from, to), or from - 1 if none
	let i = to - 1;
	while (i >= from && lines[i].trim() === "") i--;
	return i;
}

/**
 * Merge rolled sections into today's note. Blocks go to the end of the section with the
 * same H2 heading; missing sections are appended at the end of the note. Tasks whose text
 * (ignoring the counter) already exists in the target section are skipped.
 */
export function mergeInto(todayText: string, rolled: RolledSection[]): { text: string; added: number; skipped: number } {
	let lines = splitLines(todayText);
	let added = 0;
	let skipped = 0;

	for (const sec of rolled) {
		const parsed = parseNote(lines.join("\n"));
		const target = parsed.sections.find((s) => s.heading !== null && s.heading === sec.heading);
		const existingKeys = new Set(
			parsed.sections.filter((s) => s.heading === sec.heading).flatMap((s) => s.tasks.map((t) => taskKey(t.task.text))),
		);
		const fresh = sec.blocks.filter((b) => {
			const t = parseTaskLine(b[0]);
			const dup = t !== null && existingKeys.has(taskKey(t.text));
			if (dup) skipped++;
			return !dup;
		});
		if (fresh.length === 0 && (target || sec.heading === null)) continue;
		const payload = fresh.flat();
		added += fresh.length;

		if (sec.heading === null) {
			// Headingless tasks: before the first H2, after frontmatter and any leading H1/text.
			const firstH2 = parsed.sections.find((s) => s.headingLine !== null)?.headingLine ?? lines.length;
			const last = trimTrailingBlank(lines, parsed.bodyStart, firstH2);
			const insertAt = last + 1;
			const after = insertAt === firstH2 && firstH2 < lines.length ? [""] : [];
			lines = [...lines.slice(0, insertAt), ...payload, ...after, ...lines.slice(insertAt)];
			continue;
		}

		if (target && target.headingLine !== null) {
			const next = parsed.sections.find((s) => s.headingLine !== null && s.headingLine > target.headingLine!);
			let sectionEnd = next?.headingLine ?? lines.length;
			// stop at an H1 too
			for (let i = target.headingLine + 1; i < sectionEnd; i++) {
				if (/^# /.test(lines[i])) {
					sectionEnd = i;
					break;
				}
			}
			const last = trimTrailingBlank(lines, target.headingLine + 1, sectionEnd);
			const insertAt = Math.max(last, target.headingLine) + 1;
			lines = [...lines.slice(0, insertAt), ...payload, ...lines.slice(insertAt)];
		} else {
			const last = trimTrailingBlank(lines, 0, lines.length);
			const head = lines.slice(0, last + 1);
			const sep = head.length > 0 ? [""] : [];
			lines = [...head, ...sep, `## ${sec.heading}`, ...payload, ""];
		}
	}

	let text = lines.join("\n");
	if (!text.endsWith("\n")) text += "\n";
	return { text, added, skipped };
}

export function renderSections(rolled: RolledSection[]): string {
	return mergeInto("", rolled).text;
}

// ---------------------------------------------------------------- Editing helpers

export type CloseStatus = "x" | "-";

/** Find the top-level task line that owns line `n` (itself, or the task above whose block contains it). */
export function owningTaskLine(lines: string[], n: number): number | null {
	for (let i = n; i >= 0 && n - i < 500; i--) {
		const t = parseTaskLine(lines[i]);
		if (t && blockEnd(lines, i) >= n) {
			if (t.indent === "") return i;
			continue; // nested task: keep searching for the top-level parent
		}
		if (i !== n && lines[i].trim() !== "" && indentWidth(lines[i]) === 0) return null;
	}
	return null;
}

function childIndent(lines: string[], taskLine: number): string {
	const end = blockEnd(lines, taskLine);
	for (let i = taskLine + 1; i <= end; i++) {
		if (indentWidth(lines[i]) > indentWidth(lines[taskLine])) return leadingWhitespace(lines[i]);
	}
	return leadingWhitespace(lines[taskLine]) + "  ";
}

export interface BlockEdit {
	fromLine: number;
	toLine: number; // inclusive
	lines: string[]; // replacement
	cursor?: { line: number; ch: number };
}

/** Close the task at `taskLine` with the given status, optionally adding an [Outcome] line as its first child (newest first). */
export function closeTaskEdit(lines: string[], taskLine: number, status: CloseStatus, outcome: string, date: string): BlockEdit {
	const end = blockEnd(lines, taskLine);
	const block = lines.slice(taskLine, end + 1);
	block[0] = block[0].replace(/\[.\]/, `[${status}]`);
	const text = outcome.trim();
	if (text) block.splice(1, 0, `${childIndent(lines, taskLine)}- ${date} ${outcomeTag(status === "-")} ${text}`);
	return { fromLine: taskLine, toLine: end, lines: block };
}

/** Add a dated update line `- <date>: <text>` as the task's first child, so updates read newest first. */
export function addUpdateEdit(lines: string[], taskLine: number, date: string, text: string): BlockEdit {
	const end = blockEnd(lines, taskLine);
	const block = lines.slice(taskLine, end + 1);
	block.splice(1, 0, `${childIndent(lines, taskLine)}- ${date}: ${text.trim()}`);
	return { fromLine: taskLine, toLine: end, lines: block };
}

/** The H2 project heading line at or above line `n`, or null if `n` is outside a project (before any H2, or after an H1). */
export function projectHeadingLine(lines: string[], n: number): number | null {
	for (let i = Math.min(n, lines.length - 1); i >= 0; i--) {
		const h = HEADING_RE.exec(lines[i]);
		if (h && h[1].length <= 2) return h[1].length === 2 ? i : null;
	}
	return null;
}

/**
 * The last line of the project under H2 line `headingLine`: the end of its last top-level task block, or the
 * heading itself when it has no tasks.
 */
export function projectEnd(lines: string[], headingLine: number): number {
	let end = headingLine;
	for (let i = headingLine + 1; i < lines.length; i++) {
		const h = HEADING_RE.exec(lines[i]);
		if (h && h[1].length <= 2) break;
		const t = parseTaskLine(lines[i]);
		if (t && t.indent === "") {
			end = blockEnd(lines, i);
			i = end;
		}
	}
	return end;
}

/** Insert an empty open task `- [ ] ` at the end of the project under H2 line `headingLine`, with the cursor on it. */
export function addTaskEdit(lines: string[], headingLine: number): BlockEdit {
	const at = projectEnd(lines, headingLine);
	return { fromLine: at, toLine: at, lines: [lines[at], "- [ ] "], cursor: { line: at + 1, ch: 6 } };
}

/** Pick the item with the latest date strictly before `current`. */
export function pickPrevious<T>(items: { date: number; item: T }[], current: number): T | null {
	let best: { date: number; item: T } | null = null;
	for (const it of items) {
		if (it.date < current && (!best || it.date > best.date)) best = it;
	}
	return best ? best.item : null;
}

// ---------------------------------------------------------------- Line classification (editor decorations)

export type LineSource = readonly string[] | { readonly length: number; line(i: number): string };

function lineAt(src: LineSource, i: number): string {
	return Array.isArray(src) ? (src as readonly string[])[i] : (src as { line(i: number): string }).line(i);
}

export type LineKind = "heading" | "task" | "update" | "outcome" | "child" | "other";

export interface LineInfo {
	line: number;
	kind: LineKind;
	state?: TaskState; // own state, for top-level tasks
	stale?: boolean;
	counter?: { n: number; from: number; to: number }; // char offsets of "(Nd)" in the line
	parentLine?: number;
	parentState?: TaskState; // for lines inside a task block
	tag?: { from: number; to: number }; // char offsets of "[Outcome]:" or "[Outcome] (cancelled):"
	cancelled?: boolean; // outcome lines: the task was cancelled (marker on the line, or a [-] parent)
}

const COUNTER_POS_RE = /\((\d+)d\)\s*$/;
const DATED_UPDATE_RE = /^\s*[-*+] \d\S*:(?:\s|$)/;
const MAX_PARENT_LOOKBACK = 300;

/** Top-level task owning indented line `i`, or null. Walks up at most MAX_PARENT_LOOKBACK lines. */
function findParent(src: LineSource, i: number): number | null {
	for (let j = i - 1; j >= 0 && i - j <= MAX_PARENT_LOOKBACK; j--) {
		const l = lineAt(src, j);
		if (l.trim() === "") continue;
		if (indentWidth(l) === 0) return parseTaskLine(l) ? j : null;
	}
	return null;
}

/** Classify lines `first..last` (inclusive, 0-based). Only looks outside the range to find parents. */
export function classifyLines(src: LineSource, first: number, last: number, staleThreshold: number): LineInfo[] {
	const out: LineInfo[] = [];
	let parent: { line: number; state: TaskState } | null = null;
	let parentSearched = false; // the parent of indented lines at the top of the range lies above `first`
	for (let i = first; i <= last && i < src.length; i++) {
		const text = lineAt(src, i);
		if (text.trim() === "") {
			// A blank line doesn't end a task block: an indented line after it still belongs to the task.
			out.push({ line: i, kind: "other" });
			continue;
		}
		if (indentWidth(text) === 0) {
			parent = null;
			parentSearched = true;
			if (HEADING_RE.test(text)) {
				out.push({ line: i, kind: "heading" });
				continue;
			}
			const task = parseTaskLine(text);
			if (!task) {
				out.push({ line: i, kind: "other" });
				continue;
			}
			parent = { line: i, state: task.state };
			const info: LineInfo = { line: i, kind: "task", state: task.state };
			const c = task.state === "rolled" ? COUNTER_POS_RE.exec(text) : null;
			if (c) {
				const n = parseInt(c[1], 10);
				info.counter = { n, from: c.index, to: c.index + c[0].trimEnd().length };
				info.stale = n >= staleThreshold;
			} else if (task.state === "rolled") {
				info.stale = false;
			}
			out.push(info);
			continue;
		}
		if (parent === null && !parentSearched) {
			parentSearched = true;
			const p = findParent(src, i);
			if (p !== null) parent = { line: p, state: parseTaskLine(lineAt(src, p))!.state };
		}
		if (parent === null) {
			out.push({ line: i, kind: "other" });
			continue;
		}
		const base = { line: i, parentLine: parent.line, parentState: parent.state };
		const o = OUTCOME_RE.exec(text);
		if (o) {
			const tagText = o[3];
			const from = outcomeTagStart(text, o);
			const cancelled = o[4] !== undefined || parent.state === "cancelled_today";
			out.push({ ...base, kind: "outcome", cancelled, tag: { from, to: from + tagText.length } });
		} else if (DATED_UPDATE_RE.test(text)) {
			out.push({ ...base, kind: "update" });
		} else {
			out.push({ ...base, kind: "child" });
		}
	}
	return out;
}

/** Smallest single replacement turning `before` into `after` (common prefix/suffix trimmed). */
export function minimalChange(before: string, after: string): { from: number; to: number; insert: string } | null {
	if (before === after) return null;
	let start = 0;
	const max = Math.min(before.length, after.length);
	while (start < max && before[start] === after[start]) start++;
	let endB = before.length;
	let endA = after.length;
	while (endB > start && endA > start && before[endB - 1] === after[endA - 1]) {
		endB--;
		endA--;
	}
	return { from: start, to: endB, insert: after.slice(start, endA) };
}
