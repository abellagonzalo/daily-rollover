# Decisions (v0.1 grilling session, 2026-11-26)

These resolve gaps in `SPEC.md`.

1. **Scope v0.1:** spec §2–3, §4A–E, §5. §4F (Rollover Inspector) is a stretch goal.
2. **Format:** spec format only (`## Project` + `- [ ]`). No migration or compatibility with other note styles.
3. **Daily note detection:** a file is a daily note when it is inside the daily notes folder **and** its path (relative to the folder, minus `.md`) parses strictly with the daily note filename format. Folder and format default to the core Daily Notes plugin's settings (fallback: vault root and `YYYY-MM-DD`). "Previous note" = latest daily note with an earlier date.
4. **What rollover copies:** only task blocks (a top-level task line + its indented children). Free text, frontmatter, H1s and non-task content stay in the old note. Tasks before the first H2 roll into a headingless block at the top.
5. **Merge into a non-empty note:** after a confirmation modal, rolled blocks are appended to the end of the matching `## Project` section (exact heading text); missing sections are appended at the end of the note. Tasks whose text (ignoring `(Nd)`, case-insensitive) already exists in that section are skipped, so rolling over twice is idempotent.
6. **`(Nd)` counter:** +1 per rollover, not calendar days.
7. **Outcome prompt:** an Obsidian `Modal` (not an anchored popover). Checkbox clicks are intercepted in Live Preview only; Reading view keeps default behaviour. Enter saves; Esc closes the task without an outcome; clicking outside aborts.
8. **Tooling:** sample-plugin layout (TypeScript + esbuild), Vitest unit tests on the pure `src/markdown.ts` module, GitHub Actions release on tag (BRAT-installable). No community directory submission.
9. **Cancelled outcomes:** closing as *Cancelled* writes `  - YYYY-MM-DD [Outcome] (cancelled): text`, because `[s]` loses the difference between `[x]` and `[-]`. Rollover adds the marker to unmarked outcome lines under a `[-]` task (lines typed by hand or written before the marker existed). In the editor, an outcome counts as cancelled when it has the marker or its task is `[-]`.
10. **Blank lines inside a task block:** an indented line belongs to the task above it even after one or more blank lines. Blank lines at the end of a block are not part of it.
11. **Pop-out windows:** checkbox clicks are caught in every window, including pop-outs opened before or after the plugin loads.
12. **Visual design:** follows the design mock-up rather than SPEC §C. Rolled and `[s]` tasks are tinted cards (task line, sub-bullets, blank lines between them) with a 3px accent bar: grey for rolled, amber for stale, accent colour for `[s]`; new and closed tasks stay flat. Rolled tasks show a *Locked* pill (soft lock, see SPEC §D) and an *Append update* row at the bottom of the card instead of an inline `+ Update` button; `[s]` tasks show an *Auto-purges on next rollover* row. Sub-bullets are muted with monospace dates. The action bar shows a task summary and, in standup mode, a banner; standup mode also dims headings of projects without `[s]` tasks. The rows are CM6 block widgets, so they live in a StateField over the whole note.
