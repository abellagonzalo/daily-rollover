import { describe, expect, it } from "vitest";
import { classifyLines } from "../src/markdown";

const NOTE = [
	"## Website Redesign", // 0
	"- [s] Finalize hero section copy", // 1
	"  - 2026-11-24: Draft shared", // 2
	"  - 2026-11-24 [Outcome]: Approved by marketing", // 3
	"- [ ] Fix mobile nav menu bug (3d)", // 4
	"  - 2026-11-23: Reproduced on iOS Safari", // 5
	"- [-] Old idea (1d)", // 6
	"  - 2026-11-26 [Outcome]: Not needed", // 7
	"Free text", // 8
];

describe("classifyLines", () => {
	it("classifies tasks with their state, counter range and stale flag", () => {
		const [, standup, , , rolled] = classifyLines(NOTE, 0, NOTE.length - 1, 3);
		expect(standup).toMatchObject({ kind: "task", state: "standup_yesterday" });
		expect(rolled).toMatchObject({ kind: "task", state: "rolled", stale: true, counter: { n: 3, from: 30, to: 34 } });
		expect(NOTE[4].slice(30, 34)).toBe("(3d)");
	});

	it("attaches children to their parent state and finds the [Outcome] tag", () => {
		const info = classifyLines(NOTE, 0, NOTE.length - 1, 3);
		expect(info[2]).toMatchObject({ kind: "update", parentState: "standup_yesterday" });
		expect(info[3]).toMatchObject({ kind: "outcome", parentState: "standup_yesterday", tag: { from: 15, to: 25 } });
		expect(NOTE[3].slice(15, 25)).toBe("[Outcome]:");
		expect(info[7]).toMatchObject({ kind: "outcome", parentState: "cancelled_today" });
		expect(info[0].kind).toBe("heading");
		expect(info[8].kind).toBe("other");
	});

	it("finds the parent when only a child is in range (viewport starts mid-block)", () => {
		const info = classifyLines(NOTE, 5, 5, 3);
		expect(info).toHaveLength(1);
		expect(info[0]).toMatchObject({ line: 5, kind: "update", parentState: "rolled", parentLine: 4 });
	});

	it("is not stale below the threshold", () => {
		expect(classifyLines(["- [ ] a (2d)"], 0, 0, 3)[0].stale).toBe(false);
	});
});

describe("outcome lines with custom date formats", () => {
	it("recognises [Outcome] after a date containing spaces", () => {
		const info = classifyLines(["- [x] Task", "  - Nov 26, 2026 [Outcome]: Done"], 0, 1, 3);
		expect(info[1]).toMatchObject({ kind: "outcome", parentState: "done_today" });
	});
});

describe("children after a blank line", () => {
	const lines = ["- [s] Task", "  - 2026-11-25: first", "", "  - 2026-11-26 [Outcome]: Shipped", "Free text", "", "  - orphan"];

	it("keep their parent", () => {
		const info = classifyLines(lines, 0, 6, 3);
		expect(info[3]).toMatchObject({ kind: "outcome", parentLine: 0, parentState: "standup_yesterday" });
		expect(info[6]).toMatchObject({ kind: "other" });
	});

	it("keep their parent when the visible range starts below the gap", () => {
		expect(classifyLines(lines, 3, 3, 3)[0]).toMatchObject({ kind: "outcome", parentLine: 0 });
		expect(classifyLines(lines, 6, 6, 3)[0]).toMatchObject({ kind: "other" });
	});
});

describe("outcome resolution", () => {
	const lines = [
		"- [s] Rolled cancel", // 0
		"  - 2026-11-25 [Outcome] (cancelled): Not needed", // 1
		"- [s] Rolled done", // 2
		"  - 2026-11-25 [Outcome]: Shipped", // 3
		"- [-] Cancelled by hand", // 4
		"  - 2026-11-26 [Outcome]: Dropped", // 5
	];
	const info = classifyLines(lines, 0, lines.length - 1, 3);

	it("is cancelled when the marker is present, even under [s]", () => {
		expect(info[1]).toMatchObject({ kind: "outcome", cancelled: true, tag: { from: 15, to: 37 } });
		expect(lines[1].slice(15, 37)).toBe("[Outcome] (cancelled):");
	});

	it("is completed under [s] without the marker", () => {
		expect(info[3]).toMatchObject({ kind: "outcome", cancelled: false });
	});

	it("is cancelled under a [-] task without the marker", () => {
		expect(info[5]).toMatchObject({ kind: "outcome", cancelled: true });
	});
});
