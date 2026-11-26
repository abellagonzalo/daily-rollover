import { describe, expect, it } from "vitest";
import {
	addTaskEdit,
	addUpdateEdit,
	closeTaskEdit,
	hasContent,
	hasRolledItems,
	hasTasks,
	mergeInto,
	owningTaskLine,
	parseNote,
	parseTaskLine,
	pickPrevious,
	projectEnd,
	projectHeadingLine,
	renderSections,
	rollover,
} from "../src/markdown";

const opts = { pruneEmptySections: true };

const SPEC_EXAMPLE = `## Website Redesign
- [s] Finalize hero section copy
  - 2026-11-24 [Outcome]: Approved by marketing and merged to main
- [ ] Fix mobile nav menu bug (3d)
  - 2026-11-23: Reproduced on iOS Safari
- [x] Update footer copyright year
  - 2026-11-26 [Outcome]: Deployed in hotfix #18

## Client Onboarding
- [ ] Draft welcome email sequence
`;

describe("parseTaskLine", () => {
	it("classifies every state", () => {
		expect(parseTaskLine("- [ ] a")?.state).toBe("new");
		expect(parseTaskLine("- [ ] a (2d)")?.state).toBe("rolled");
		expect(parseTaskLine("- [ ] a (2d)")?.counter).toBe(2);
		expect(parseTaskLine("- [x] a")?.state).toBe("done_today");
		expect(parseTaskLine("- [-] a")?.state).toBe("cancelled_today");
		expect(parseTaskLine("- [s] a")?.state).toBe("standup_yesterday");
		expect(parseTaskLine("- plain bullet")).toBeNull();
	});

	it("only treats a trailing (Nd) as a counter", () => {
		expect(parseTaskLine("- [ ] ship (2d) feature")?.counter).toBeNull();
	});
});

describe("rollover", () => {
	it("applies the state machine to the spec example", () => {
		expect(renderSections(rollover(SPEC_EXAMPLE, opts))).toBe(`## Website Redesign
- [ ] Fix mobile nav menu bug (4d)
  - 2026-11-23: Reproduced on iOS Safari
- [s] Update footer copyright year
  - 2026-11-26 [Outcome]: Deployed in hotfix #18

## Client Onboarding
- [ ] Draft welcome email sequence (1d)
`);
	});

	it("strips the counter from closed tasks and keeps cancelled children", () => {
		const out = renderSections(rollover("## P\n- [-] Old idea (5d)\n  - 2026-11-26 [Outcome]: Not needed\n", opts));
		expect(out).toBe("## P\n- [s] Old idea\n  - 2026-11-26 [Outcome] (cancelled): Not needed\n");
	});

	it("purges standup tasks with all children, including nested sub-tasks", () => {
		const src = "## P\n- [s] Gone\n  - 2026-11-25: update\n  - [ ] nested\n    - deeper\n- [ ] Stay\n";
		expect(renderSections(rollover(src, opts))).toBe("## P\n- [ ] Stay (1d)\n");
	});

	it("prunes empty projects only when configured", () => {
		const src = "## Empty\n- [s] Gone\n\n## Full\n- [ ] Keep\n";
		expect(rollover(src, opts).map((s) => s.heading)).toEqual(["Full"]);
		expect(rollover(src, { pruneEmptySections: false }).map((s) => s.heading)).toEqual(["Empty", "Full"]);
	});

	it("never rolls over a project without tasks, even when not pruning", () => {
		const src = "## NoTasks\nJust a note\n\n## Empty\n\n## Full\n- [ ] Keep\n";
		expect(rollover(src, { pruneEmptySections: false }).map((s) => s.heading)).toEqual(["Full"]);
	});

	it("ignores frontmatter, H1, free text and code fences", () => {
		const src = `---
tags: daily
---
# 2026-11-26
Some free text
- [ ] Loose task

## Project
Notes about the project
**09:00**

- [ ] Real task
\`\`\`
- [ ] not a task
\`\`\`
`;
		expect(renderSections(rollover(src, opts))).toBe("- [ ] Loose task (1d)\n\n## Project\n- [ ] Real task (1d)\n");
	});

	it("does not crash on empty or odd input", () => {
		expect(rollover("", opts)).toEqual([]);
		expect(rollover("---\nunterminated", opts)).toEqual([]);
		expect(rollover("- [ ]", opts)[0].blocks).toEqual([["- [ ] (1d)"]]);
	});

	it("preserves custom status characters on open tasks", () => {
		expect(renderSections(rollover("## P\n- [/] Half done\n", opts))).toBe("## P\n- [/] Half done (1d)\n");
	});
});

describe("mergeInto", () => {
	const rolled = rollover("## A\n- [ ] One\n\n## B\n- [ ] Two\n", opts);

	it("writes into an empty note", () => {
		expect(mergeInto("", rolled).text).toBe("## A\n- [ ] One (1d)\n\n## B\n- [ ] Two (1d)\n");
	});

	it("keeps frontmatter and H1 of a template", () => {
		expect(mergeInto("---\na: 1\n---\n# Today\n", rolled).text).toBe(
			"---\na: 1\n---\n# Today\n\n## A\n- [ ] One (1d)\n\n## B\n- [ ] Two (1d)\n",
		);
	});

	it("appends to matching sections and skips duplicates", () => {
		const today = "## B\n- [ ] Two\n- [ ] Fresh\n\n## C\n- [ ] Other\n";
		const res = mergeInto(today, rolled);
		expect(res.text).toBe("## B\n- [ ] Two\n- [ ] Fresh\n\n## C\n- [ ] Other\n\n## A\n- [ ] One (1d)\n");
		expect(res.added).toBe(1);
		expect(res.skipped).toBe(1);
	});

	it("is idempotent when rolling over twice", () => {
		const once = mergeInto("", rolled).text;
		expect(mergeInto(once, rolled).text).toBe(once);
	});

	it("inserts into a section before the next heading", () => {
		const today = "## A\n- [ ] Existing\n  - child\n\n## Z\n- [ ] z\n";
		expect(mergeInto(today, rollover("## A\n- [ ] One\n", opts)).text).toBe(
			"## A\n- [ ] Existing\n  - child\n- [ ] One (1d)\n\n## Z\n- [ ] z\n",
		);
	});

	it("places headingless tasks before the first H2", () => {
		const r = rollover("- [ ] Loose\n", opts);
		expect(mergeInto("# Day\n\n## A\n- [ ] a\n", r).text).toBe("# Day\n- [ ] Loose (1d)\n\n## A\n- [ ] a\n");
	});
});

describe("note checks", () => {
	it("hasContent ignores frontmatter, headings and blanks", () => {
		expect(hasContent("---\na: 1\n---\n# Title\n\n## Project\n")).toBe(false);
		expect(hasContent("## Project\n- [ ] task\n")).toBe(true);
	});

	it("hasRolledItems detects counters and standup tasks", () => {
		expect(hasRolledItems("- [ ] a\n- [x] b\n")).toBe(false);
		expect(hasRolledItems("- [ ] a (1d)\n")).toBe(true);
		expect(hasRolledItems("- [s] a\n")).toBe(true);
	});

	it("parseNote keeps children attached", () => {
		const p = parseNote(SPEC_EXAMPLE);
		expect(p.sections[1].tasks[1].children).toEqual(["  - 2026-11-23: Reproduced on iOS Safari"]);
	});
});

describe("editing helpers", () => {
	const lines = ["## P", "- [ ] Task (2d)", "  - 2026-11-25: first", "- [ ] Next"];

	it("closeTaskEdit adds the outcome as first child", () => {
		const e = closeTaskEdit(lines, 1, "x", "Shipped", "2026-11-26");
		expect(e).toMatchObject({ fromLine: 1, toLine: 2 });
		expect(e.lines).toEqual(["- [x] Task (2d)", "  - 2026-11-26 [Outcome]: Shipped", "  - 2026-11-25: first"]);
	});

	it("closeTaskEdit marks a cancelled outcome so it survives rollover to [s]", () => {
		expect(closeTaskEdit(lines, 3, "-", "Not needed", "2026-11-26").lines).toEqual([
			"- [-] Next",
			"  - 2026-11-26 [Outcome] (cancelled): Not needed",
		]);
	});

	it("closeTaskEdit without outcome only flips the status", () => {
		expect(closeTaskEdit(lines, 3, "-", "  ", "2026-11-26").lines).toEqual(["- [-] Next"]);
	});

	it("addUpdateEdit adds a dated line with the update text", () => {
		const e = addUpdateEdit(lines, 3, "2026-11-26", "  Shipped it ");
		expect(e.lines).toEqual(["- [ ] Next", "  - 2026-11-26: Shipped it"]);
		expect(e.cursor).toBeUndefined();
	});

	it("addUpdateEdit reuses tab indentation of existing children", () => {
		expect(addUpdateEdit(["- [ ] T", "\t- old"], 0, "D", "x").lines).toEqual(["- [ ] T", "\t- D: x", "\t- old"]);
	});

	it("addUpdateEdit puts the newest update first", () => {
		expect(addUpdateEdit(lines, 1, "2026-11-26", "second").lines).toEqual([
			"- [ ] Task (2d)",
			"  - 2026-11-26: second",
			"  - 2026-11-25: first",
		]);
	});

	it("owningTaskLine finds the parent from a child line", () => {
		expect(owningTaskLine(lines, 2)).toBe(1);
		expect(owningTaskLine(lines, 1)).toBe(1);
		expect(owningTaskLine(lines, 0)).toBeNull();
	});

	it("pickPrevious skips gaps and future notes", () => {
		const items = [10, 12, 15, 20].map((d) => ({ date: d, item: d }));
		expect(pickPrevious(items, 15)).toBe(12);
		expect(pickPrevious(items, 10)).toBeNull();
	});
});

describe("review fixes", () => {
	it("hasTasks ignores template text without tasks", () => {
		expect(hasTasks("# Daily\nSome template prompt\n## Project\n")).toBe(false);
		expect(hasTasks("## Project\n- [ ] a\n")).toBe(true);
	});
});

describe("indented lines after a blank line", () => {
	it("roll over with their task", () => {
		const note = `## P
- [ ] Task
  - 2026-11-25: first

  - 2026-11-26: after a gap
- [x] Done

- [ ] Next
`;
		expect(renderSections(rollover(note, opts))).toBe(`## P
- [ ] Task (1d)
  - 2026-11-25: first

  - 2026-11-26: after a gap
- [s] Done
- [ ] Next (1d)
`);
	});
});

describe("rolling over a cancelled task", () => {
	it("marks its unmarked outcome lines as cancelled, leaving updates and marked lines alone", () => {
		const note = `- [-] Dropped (2d)
  - 2026-11-25: tried
  - 2026-11-26 [Outcome]: Not needed
  - 2026-11-26 [Outcome] (cancelled): Already marked
- [x] Shipped
  - 2026-11-26 [Outcome]: Done
`;
		expect(renderSections(rollover(note, opts))).toBe(`- [s] Dropped
  - 2026-11-25: tried
  - 2026-11-26 [Outcome] (cancelled): Not needed
  - 2026-11-26 [Outcome] (cancelled): Already marked
- [s] Shipped
  - 2026-11-26 [Outcome]: Done
`);
	});
});

describe("adding a task to a project", () => {
	const note = ["## A", "- [ ] one", "  - 2026-11-26: upd", "", "Some note", "## B", "", "# Other", "- [ ] loose"];

	it("projectHeadingLine finds the H2 above, but not across an H1", () => {
		expect(projectHeadingLine(note, 2)).toBe(0);
		expect(projectHeadingLine(note, 0)).toBe(0);
		expect(projectHeadingLine(note, 6)).toBe(5);
		expect(projectHeadingLine(note, 8)).toBeNull();
	});

	it("projectEnd is the end of the last task block, or the heading when there are none", () => {
		expect(projectEnd(note, 0)).toBe(2);
		expect(projectEnd(note, 5)).toBe(5);
	});

	it("addTaskEdit inserts an empty task after the last block and puts the cursor on it", () => {
		const e = addTaskEdit(note, 0);
		expect(e).toEqual({ fromLine: 2, toLine: 2, lines: ["  - 2026-11-26: upd", "- [ ] "], cursor: { line: 3, ch: 6 } });
		expect(addTaskEdit(note, 5).lines).toEqual(["## B", "- [ ] "]);
	});
});
