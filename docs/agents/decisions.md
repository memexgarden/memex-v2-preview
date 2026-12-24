# Decisions

The choices of Memex that have a reason that the code cannot show. Add an entry
for such a choice. Keep it to the choice, the reason, and the rule that follows
from it. A person approves each change to an entry.

## Engineering

- **The template is the engineering foundation, not the application stack.**
  Memex takes its code architecture, UI system, lint rules, agent files, and
  review from `memexgarden/vibecoding-boilerplate`. A move of the application to
  the template's stack would be a rewrite, and the template does not model the
  extension and mobile runtimes. Memex owns only the template files that
  `ownPaths` in `template-version.json` lists, each with a reason.
- **pnpm for all packages and tools**, also for the tools that CI installs. The
  scripts of the template call pnpm, so another package manager cannot run
  them.
- **Stock coss parts directly, with stock tokens.** Memex has no theme presets
  and no wrappers around coss parts, except for approved project-registry parts
  in `registry.project.json`: the `overlay-button` glass and overlay controls
  (`GlassButton`, `GlassGroup`, `GlassSelectButton`, `OverlayButton`,
  `OverlayBadge`), approved by Oliver for mobile toolbars and controls over
  content, `drop-zone` (`DropZone`), approved by Oliver for interactive file
  drop targets, `tile` (`Tile`), approved by Oliver for muted landing
  feature tiles and callout panels, and `feature-title` (`FeatureTitle`),
  approved by Oliver for the display headings of the pricing cards and
  hosting tiles. The [UI components](ui-components.md)
  document has the rules.
- **The provider runtime is the only AI runtime.** It replaced the Mastra agent
  runtime, which needed its own workspace, service, and database tables.
- **`dev:*:prod` is always a dev build.** In `dev:*:prod` scripts, `prod` only
  selects the production backend (URLs, env files, emulator flags); never branch
  build strategy (`NODE_ENV`, minification, dev manifest, hot reload) on
  `MODE=production` inside a dev launcher.
- **No self-hosted backwards compatibility before release.** While self-hosted
  Memex is unreleased, change self-hosting settings, env vars, and setup flows
  outright without legacy shims or "existing installs" handoff risks (revisit
  once self-hosted releases).

## Reviews and tests

- **The agent review runs on the author's computer.** `pnpm run pr:ship` runs
  both models and posts a sign-off, and CI then starts no model for that head.
  [Agent review](agent-review.md) describes the sign-off.
- **Run [CI](ci.md) on ready pull requests and drafts labelled
  `remote-babysit`.** Standard GitHub runners are free for public repositories.
  The label keeps unfinished drafts out of the full test queue.
- **Memex lints with oxlint, as the template does**, so that the template's
  review rules and documents are true for Memex too.
