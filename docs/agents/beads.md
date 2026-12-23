# Beads issue tracker

Follow the [issue rules](#issue-rules). Run
[Beads](https://github.com/gastownhall/beads) as `pnpm exec bd` (shortened below
to `bd`).

Worktrees share the main checkout's ignored `.beads/embeddeddolt/`. One process
writes at a time. Dolt commits each change automatically but never syncs by
itself. `bd doctor` does not support this setup.

Run `bd dolt pull` before work and `bd dolt push` after changes. Both use
`refs/dolt/data` on `origin`. If behind, pull and retry. Dolt merges individual
fields. `git clone` and `git fetch` omit `refs/dolt/data` on `origin`. GitHub
does not show Dolt data as issues. `__dolt_remote_info__` identifies that ref
and triggers no workflows. Anyone with push access can overwrite it. Never force
push. Branch protection, secret checks and reviews exclude issues. Never include
secrets or private data.

## Issue rules

These rules replace the instructions that beads prints. Never run bare `bd init` (it disables secret checks),
`bd prime`, `bd setup`, `bd hooks` or `bd remember`. Use `pnpm run issues:init`
for new projects or [join](#join-a-project-that-uses-beads)
when the database is missing.

- Run `pnpm exec bd dolt pull` before any other beads command each session.
  After changes run `pnpm exec bd dolt push`.
  Neither needs permission. If behind, pull and retry. Never use `bd dolt push --force`.
- Keep secrets and private data out of issues. Beads is authoritative.
  For GitHub mirrors use only `pnpm exec bd github sync --push-only` then
  push Dolt again. Never run `bd github pull` or sync without `--push-only`.
  Supply `GITHUB_TOKEN` through the environment. Never save `github.token` in tracked configuration.
- Single-session tasks need no issue. For tracked work use `pnpm exec bd ready`,
  `pnpm exec bd show <ID>` and `pnpm exec bd update <ID> --claim`.
  Record step-specific choices with `--design`. Finish with
  `pnpm exec bd close <ID> --reason="..."`.
- File unrelated problems with actionable descriptions. Report IDs and
  continue without fixing them unless asked. Priorities range from 0
  (critical) to 4 (backlog).
- For multiple sessions or pull requests create an epic and one actionable
  child per step. Record dependencies. Do not write plan files.

```sh
pnpm exec bd create --title="..." --description="..." --type=bug --priority=2
pnpm exec bd create --type=epic --title="..." --description="..."
pnpm exec bd create --parent=<epic ID> --type=task --title="..." --description="..."
pnpm exec bd dep add <step> <prerequisite>
```

File [release steps](#release-steps) in the same change
for each deployment requirement. End the commit subject with the ID in
parentheses. Give only their IDs in the handoff.

## The bd version

Run `pnpm install` after sync and remove duplicate binaries from `PATH`. Root
`package.json` pins `@beads/bd`. Older clients reject upgraded databases. A
person reviews Renovate updates in the template. Projects get them by sync.
Renovate keeps the version below 1.4.0. That release refuses each older database
until a person runs a one-way migration, and every project has its own database.
Agents must not run `bd migrate schema` or set `BD_ALLOW_MIGRATE`.

`allowBuilds` in `pnpm-workspace.yaml` permits pinned `@beads/bd` to download
about 50 MB from GitHub without checksum verification on each cache miss,
including CI.

## Join a project that uses beads

Once per machine, use the main checkout (first in `git worktree list`) on a
branch with `.beads/`. An agent can do this. Verify GitHub SSH access.

```sh
pnpm install
pnpm run issues:join
```

[Join](../../scripts/issues-join.ts) or `swamp workflow run issues-join` can run
again. It refuses linked worktrees, disables command, OS and version metrics for
this user across projects, runs `bd bootstrap` via the SSH URL in
`.beads/config.yaml`, sets mode `700` and `beads.role maintainer`, to prevent
warnings, then lists issues. Metrics default to on.

Project creation removes `.beads/` and sync skips it because it is
`templateOnly`. File template issues from a template clone.

## Turn on beads in a new project

After the first push, one person runs these commands once in the main checkout.

```sh
pnpm run issues:init
pnpm exec bd dolt push
git push
```

[Initialization](../../scripts/issues-init.ts) uses the package name or
`--prefix <name>`. It replaces the generated commit, omits `.beads/README.md`
and uses `--skip-agents` and `--skip-hooks` to preserve instructions and the
[secret check](setup.md#the-pre-commit-hook). This keeps beads from rewriting
`AGENTS.md`, `.claude/settings.json` or `.codex/`, or setting `core.hooksPath`.
The first Dolt push creates the data ref.

## Release steps

Track each deploy requirement under one open `release:next` milestone. Create it
if absent. Each step is a task labeled `release-step` that blocks the milestone.
Name services and variables. Never give values.

```sh
pnpm exec bd create --type milestone --title "Next release" --labels release:next
pnpm exec bd create --title="Set STRIPE_WEBHOOK_SECRET on the hosted backend" \
  --description="..." --labels=release-step,step:env --deps=blocks:<milestone>
```

- Use an imperative title and complete instructions. Add a matching label when
  possible. Options include `step:env`, `step:migration`, `step:infra`,
  `step:third-party`, `step:manual` and `step:order`.
- Order steps with `bd dep add <later step> <earlier step>`. Open blockers
  prevent closure.
- For human work, run `bd gate create --type human --blocks <step>`. The gate
  prevents closure. Only a person runs `bd gate resolve <gate>`.
- End the relevant commit subject with the ID in parentheses, e.g. `(app-a1b)`.
  `bd orphans --label release-step` uses this format to find open branch steps.

### Check and close a release

`pnpm run release:check --ref <commit to deploy>` lists open milestone and other
release steps in dependency order with gates and commits. Open steps fail the
check unless referenced only on other branches. Verify each manually. The check
cannot read migration ledgers or hosted settings.

After release, run `bd close <step>` for completed work. Detach remaining steps
with `bd dep remove <milestone> <step>`. Close the milestone, create its
successor, run `bd dep add <new milestone> <step>` for each outstanding step and
run `bd dolt push`.

## Stop the use of beads

1. Optionally export each repository with `bd export -o <file>`.
2. Remove the template references in `AGENTS.md`, the agent index and setup
   guide. Remove this guide and the `plan-in-docs` review rule. Remove
   `release:check`, `scripts/release-check*.ts`, `scripts/template-paths.json`
   entries and `@beads/bd` with workspace, Knip, Renovate and Prettier settings.
   Sync projects.
3. In each repository remove `.beads/` and related ignore rules. Run
   `git push origin --delete refs/dolt/data refs/heads/__dolt_remote_info__`.
   Each person removes the local database from the main checkout with
   `rm -rf .beads`.
