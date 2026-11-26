# Daily Rollover

An Obsidian plugin for a **rolling daily log**: open tasks roll forward from your previous daily note, you close them with an outcome, and you review yesterday's results in standup mode. Notes stay plain Markdown, and they still read fine with the plugin disabled.

Works on desktop and mobile.

## Note format

Tasks live under `## Project` headings:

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

| Syntax | State | On rollover |
| --- | --- | --- |
| `- [ ] Task` | new | becomes `- [ ] Task (1d)` |
| `- [ ] Task (Nd)` | rolled | counter goes to `(N+1d)`; it counts rollovers, not calendar days |
| `- [x] Task` | completed today | becomes `- [s] Task` (counter stripped, outcome kept) |
| `- [-] Task` | cancelled today | becomes `- [s] Task` |
| `- [s] Task` | standup (yesterday's result) | deleted together with its sub-bullets |
| `  - YYYY-MM-DD: text` | update | kept with its task |
| `  - YYYY-MM-DD [Outcome]: text` | outcome | kept with its task |
| `  - YYYY-MM-DD [Outcome] (cancelled): text` | outcome of a cancelled task | kept with its task |

Indented lines stay attached to their task, even after a blank line. A cancelled task's outcome is marked `(cancelled)` because `[s]` doesn't say how the task was closed; the marker keeps its label grey after rollover. Only task blocks are rolled over: free text, frontmatter and H1 titles stay in the old note. Projects left with no tasks are dropped (configurable).

## Usage

- **Roll over:** the *Roll over* button in the bar at the top of a daily note, or the command *Roll over from previous note*. The source is the most recent earlier daily note, so weekends and missed days are skipped. If today's note already has content, you are asked first. Tasks are then merged into the matching `## Project` sections, and tasks already present are skipped. The button is disabled once the note contains rolled items; use *Force roll over from previous note* to override.
- **Close a task:** in Live Preview, check an open task (or run *Close task with outcome*). Pick *Completed* or *Cancelled* (Tab switches between them) and type an optional outcome. **Enter** saves; **Esc** closes the task without an outcome line; clicking outside aborts.
- **Append update:** click *Append update* at the bottom of an open task's card (or run *Add update to task*) and type the update; it is added as a dated line under the task.
- **Locked updates:** update and outcome lines are append-only. Typing in, joining or deleting one on its own is blocked (undo still works, and deleting the whole task removes its updates). Turn this off with *Lock updates* in the settings.
- **Standup mode:** dims everything except yesterday's results (`[s]`) and their outcomes.
- **Rollover inspector:** the command *Open rollover inspector* opens a sidebar listing stale tasks and the tasks the next rollover will purge.

## Settings

| Setting | Default |
| --- | --- |
| Daily notes folder | auto-detected from the core Daily Notes plugin |
| Daily note filename format | auto-detected (fallback `YYYY-MM-DD`) |
| Date format for appends | `YYYY-MM-DD` |
| Stale task threshold (days) | `3` |
| Prune empty project headers | on |
| Auto-rollover on new daily note | off |
| Prompt for outcome on close | on |
| Warn on rolled task deletion | off |

A note counts as a daily note when it is inside the daily notes folder and its path matches the filename format.

## Install

- **BRAT:** add `abellagonzalo/daily-rollover` as a beta plugin.
- **Manual:** copy `main.js`, `manifest.json` and `styles.css` from a [release](https://github.com/abellagonzalo/daily-rollover/releases) into `<vault>/.obsidian/plugins/daily-rollover/`.

## Development

```sh
npm install
npm test        # unit tests (parser, rollover, merge, editing helpers)
npm run dev     # watch build
npm run build   # typecheck + production build
```

To release, bump the version in `manifest.json`, `package.json` and `versions.json`, then push a tag with the same version (e.g. `0.1.0`). The release workflow builds the plugin and attaches the files.

## License

MIT
