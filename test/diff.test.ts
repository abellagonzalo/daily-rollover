import { describe, expect, it } from "vitest";
import { minimalChange } from "../src/markdown";

function apply(text: string, c: { from: number; to: number; insert: string }) {
	return text.slice(0, c.from) + c.insert + text.slice(c.to);
}

describe("minimalChange", () => {
	it("returns only the inserted middle part", () => {
		const before = "## A\n- [ ] a\n\n## B\n";
		const after = "## A\n- [ ] a\n- [ ] new (1d)\n\n## B\n";
		const c = minimalChange(before, after);
		expect(c).toEqual({ from: 13, to: 13, insert: "- [ ] new (1d)\n" });
		expect(apply(before, c!)).toBe(after);
	});

	it("returns null when nothing changed", () => {
		expect(minimalChange("same", "same")).toBeNull();
	});

	it("handles a full replacement", () => {
		expect(apply("abc", minimalChange("abc", "xyz")!)).toBe("xyz");
	});
});
