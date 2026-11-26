# Obsidian Plugin Specification: Daily Rollover

> Original specification. Gaps and choices made during implementation are recorded in `DECISIONS.md`.

## 1. Overview & Architecture

Build an Obsidian plugin in **TypeScript** using the official Obsidian API and **CodeMirror 6 (CM6)** extensions. The plugin automates a **Rolling Daily Log** workflow while remaining strictly **Markdown-first**—every note must remain clean, human-readable plain text even if the plugin is disabled.

* **Target Platform:** Obsidian Desktop & Mobile (no Node-only APIs).
* **Core Dependencies:** `obsidian`, `@codemirror/view`, `@codemirror/state`.
* **File Scope:** Activate editor decorations and the action bar only on notes inside the configured Daily Notes folder (auto-detected from Obsidian's core Daily Notes plugin settings by default, with an override in plugin settings).

---

## 2. Markdown Data Model & Syntax

Tasks are grouped under Markdown H2 headings (`## Project Name`). Each task's lifecycle state and history are encoded directly in standard Markdown checklist syntax plus lightweight inline metadata:

| State / Element | Markdown Syntax | Meaning |
| --- | --- | --- |
| **`new`** | `- [ ] Task text` | Created today. Freely editable and deletable. |
| **`rolled`** | `- [ ] Task text (2d)` | Copied from a previous day. `(Nd)` tracks consecutive days rolled. |
| **`done_today`** | `- [x] Task text` | Closed as **Completed** today. Rolls over for 1 day as `standup_yesterday`. |
| **`cancelled_today`** | `- [-] Task text` | Closed as **Cancelled / Won't Do** today. Rolls over for 1 day as `standup_yesterday`. |
| **`standup_yesterday`** | `- [s] Task text` | Any closed task (`[x]` or `[-]`) rolled over for 1 day for standup, then purged on the next rollover. |
| **Appended Update** | `  - YYYY-MM-DD: Update note` | Indented sub-bullet under a task, preserving append-only history. |
| **Outcome Entry** | `  - YYYY-MM-DD [Outcome]: Summary` | Indented sub-bullet appended when closing a task, capturing its final resolution. |

### Example Note

```markdown
## Website Redesign
- [s] Finalize hero section copy
  - 2026-11-24 [Outcome]: Approved by marketing and merged to main
- [ ] Fix mobile nav menu bug (3d)
  - 2026-11-23: Reproduced on iOS Safari
- [x] Update footer copyright year
  - 2026-11-26 [Outcome]: Deployed in hotfix #18

## Client Onboarding
- [ ] Draft welcome email sequence
```

---

## 3. Core Rollover Algorithm (State Machine)

Triggered via the **Roll Over from Previous Note** command or the Action Bar button.

1. **Locate Source Note:** Find the most recent Daily Note chronologically prior to the current note (do not assume yesterday's date exists; skip weekends or missed days).
2. **Parse Source Note:** Parse into H2 project sections and their child task blocks (a task line plus all its indented child lines).
3. **Transform Tasks:**
   * **`standup_yesterday` (`- [s]`):** **Delete** the task and all its indented sub-bullets (including updates and `[Outcome]` lines).
   * **`done_today` (`- [x]`) and `cancelled_today` (`- [-]`):** Convert checkbox to `- [s]` (`standup_yesterday`). Strip any `(Nd)` rollover counter from the parent line. **Preserve** all indented sub-bullets, including the `[Outcome]` line, so the resolution is ready for standup.
   * **`new` (`- [ ]` without `(Nd)`):** Convert to `rolled` by appending `(1d)` to the end of the task line.
   * **`rolled` (`- [ ]` with `(Nd)`):** Increment counter to `((N+1)d)`. Preserve all indented sub-bullets.
4. **Prune Empty Projects:** An H2 project section with no tasks in the source note is never rolled over. If a section has zero remaining tasks after purging, omit the H2 header from the new note (configurable in settings).
5. **Write to Today's Note:**
   * If today's note is empty (or contains only frontmatter/template), insert the transformed content.
   * If today's note already has content, prompt the user with a confirmation modal before appending/merging to prevent accidental overwrites.

---

## 4. UI & Editor Specifications

### A. Daily Note Action Bar

Inject a slim, horizontal bar at the top of the Markdown view (below the note title/properties) when viewing a Daily Note:

* **Button: `Roll Over`** — Executes the Rollover Algorithm. Disabled if the note already contains rolled-over items (with a tooltip explaining why; provide a secondary `Force Roll Over` command in the Command Palette).
* **Toggle: `Standup Mode`** — Toggles a CSS class (`.daily-rollover-standup-mode`) on the editor container.

### B. Close-Task Outcome Prompt

When a user checks off an active task (`new` or `rolled`) in Live Preview—or invokes the `Close Task with Outcome` command:

1. **Trigger:** Intercept the checkbox toggle when `Prompt for Outcome on Close` is enabled in settings.
2. **Popover / Modal:** Display a lightweight, keyboard-first prompt anchored near the task (or a minimal Obsidian `Modal`):
   * **Resolution Selector:** Toggle pills for `Completed` (`- [x]`, default) or `Cancelled` (`- [-]`).
   * **Outcome Input:** Single-line text field with placeholder `"Outcome / resolution (optional)..."` auto-focused on open.
   * **Keyboard Shortcuts:**
     * `Enter`: Saves the selected status and appends `  - YYYY-MM-DD [Outcome]: <text>` as the first indented sub-bullet under the task (newest first) (if text is non-empty).
     * `Esc` (or `Enter` on empty input): Closes the task with the selected status without appending an outcome line.

### C. CodeMirror 6 Live Preview Decorations

Use CM6 `ViewPlugin` and `Decoration` (`mark` and `widget`) to style lines in Live Preview without altering underlying Markdown:

* **`new` tasks:** Standard Obsidian styling.
* **`rolled` tasks:**
  * Apply a subtle left accent border (`border-left: 2px solid var(--interactive-accent)`).
  * Render `(Nd)` as a compact pill widget. If `N >= staleThreshold` (default `3`), style the pill in amber/warning color (`var(--text-warning)`).
  * Render an inline `+ Update` button widget at the end of the line. Clicking it inserts a new indented line directly below the task, above its existing sub-bullets (newest first), pre-filled with ` - YYYY-MM-DD:` and places the cursor at the end.
* **`standup_yesterday` (`- [s]`) tasks:**
  * Render a soft background highlight and a `Standup` pill badge.
  * Tooltip on hover: *"Will be automatically removed on next rollover."*
* **`[Outcome]` sub-bullets:**
  * Style the `[Outcome]:` tag as a subtle pill badge (green-tinted for completed tasks, muted/gray for cancelled tasks) so the final resolution stands out from earlier progress updates.

### D. State-Locking Guardrail (Soft Lock)

* Users **can** freely edit text on `rolled` lines to fix typos or clarify wording.
* Users **can** toggle checkboxes (`- [ ]` ↔ `- [x]` / `- [-]`).
* Deleting an entire `rolled` line via Backspace/Delete is permitted in raw text; optionally display a subtle Obsidian `Notice` reminding the user to close or cancel it instead (toggleable in settings, default **off**).

### E. Standup Mode Styling

When `.daily-rollover-standup-mode` is active on the editor:

* Dim all non-standup tasks (`new`, `rolled`, `done_today`, `cancelled_today`) to `opacity: 0.25`.
* Keep H2 project headers, `standup_yesterday` (`- [s]`) parent lines, and their `[Outcome]` sub-bullets at `opacity: 1.0`.
* Dim intermediate progress updates under `standup_yesterday` items to `opacity: 0.5` for faster scanning during meetings.

### F. Right Sidebar: Rollover Inspector (Optional View)

Register a custom `ItemView` in the right sidebar showing two collapsible sections for the active Daily Note:

1. **Stale Tasks:** Lists all `rolled` tasks where `N >= staleThreshold`. Clicking an item scrolls the editor to that line.
2. **Next Purge Preview:** Lists all `standup_yesterday` (`- [s]`) tasks that will be deleted on the next rollover.

---

## 5. Plugin Settings (`PluginSettingTab`)

* **Daily Notes Folder:** String (default: auto-detect from core Daily Notes plugin).
* **Date Format for Appends:** String (default: `YYYY-MM-DD`).
* **Stale Task Threshold (Days):** Number (default: `3`).
* **Prune Empty Project Headers:** Boolean (default: `true`).
* **Auto-Rollover on New Daily Note:** Boolean (default: `false` — automatically triggers rollover when a brand-new empty Daily Note is created).
* **Prompt for Outcome on Close:** Boolean (default: `true` — when disabled, clicking a checkbox toggles `- [x]` immediately without opening the prompt; users can still trigger it via the Command Palette).
* **Warn on Rolled Task Deletion:** Boolean (default: `false`).

---

## 6. Edge Cases & Acceptance Criteria

* **Non-Task Content:** Freeform notes, frontmatter (`---`), or H1 titles outside H2 project sections must be preserved or ignored cleanly without crashing the parser.
* **Nested Sub-Tasks:** Indented lines under a task (progress updates, outcomes, or sub-bullets) must stay attached to their parent task during rollover and purging.
* **Re-opening a Closed Task:** If a user unchecks a `done_today` or `cancelled_today` task back to `- [ ]`, do **not** delete any existing `[Outcome]` sub-bullet—preserve it as part of the append-only history.
* **Manual Markdown Edits:** If a user manually types `(3d)`, `- [s]`, or `  - YYYY-MM-DD [Outcome]: ...` in raw Markdown, CM6 decorations must immediately recognize and style them.
* **Performance:** CM6 decorations must only recompute on visible viewport ranges (`view.visibleRanges`) to keep typing lag-free on large notes.
* **Mobile Compatibility:** The outcome prompt must render cleanly above the on-screen keyboard on Obsidian Mobile without obscuring the input field.
