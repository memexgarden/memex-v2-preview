# Shared instructions

This file routes to the guides. It holds no rules for one type of work. Put
such a rule in the guide of that work and link to it here if needed.

## Every task

Read [working rules](development/working-rules.md) before any task and any
delegated brief.

## Repository

- Share code through `common`. Browser imports must work in browsers.
  Keep server-only code in `server`. Neither app may import the other
  except for client `import type` from `server/api`. Only tests may load
  `server/testing` on Node or a [second host](../../docs/agents/testing.md#a-second-test-host).
- Use the pnpm version in `package.json`. Use `pnpm run` or `pnpm exec node`
  to run the Node version pinned by `devEngines.runtime` and `.nvmrc`.
- In derived projects, never edit `templateOwned` files listed in
  `scripts/template-paths.json`. Describe the change and, with approval,
  report the gap per `sync-template`. Only a person can change `ownPaths`
  in `template-version.json`. Those paths belong to the project.
- Sync only from the branch that the [sync source](../../AGENTS.md#sync-source)
  names. Never point sync at another branch.

## Writing

Use ASD-STE100 Simplified Technical English and `unslop` for all prose,
including replies and comments. Check code, documentation, commands and
reliable sources before asking. Ask only for decisions or facts that require
the person. State what you checked if a question remains.

## Contributions

Follow [Contributing](../../CONTRIBUTING.md) and `make-commits`. In every pull request,
include `## Intent` with the agreed outcome and corrections. Omit process instructions.
If multiple outcomes are permitted, list them under that heading.

## Issue tracking

Track work in beads via `pnpm exec bd`. Read [Issue rules](../../docs/agents/beads.md#issue-rules)
before the first `bd` command of a session.

## Project documentation

Read and follow these guides before the corresponding change.

- All workspace code, including additions, moves and deletions, requires
  [code architecture](../../docs/agents/code-architecture.md).
- Tables, migrations and transactions require [database](../../docs/agents/database.md).
- Client UI requires [UI components](../../docs/agents/ui-components.md) and `ui-design`.
- Tests require [testing](../../docs/agents/testing.md).

Keep stable facts and reasons current in `docs/agents/` or project-specific
`docs/agents/project/`. Keep plans, phases, checklists and status in beads.

Keep procedures in contextual guides. Skills only link to those guides.
For fixed steps use tested scripts. Read [writing guidance](writing/unslop.md)
for prose and [commit guidance](publishing/make-commits.md) before committing.

## Instruction layers

Run the loader that the [entry point](../../AGENTS.md) names to see the active
guides in read order. For a standing rule, run it with `--target <area>`.
Create the returned file if needed. No index edit is required.

- Shared rules live in `.agents/core/`. Propose reusable changes in the
  template repository. Derived projects receive them through sync-template.
- Project rules live in `.agents/project/AGENTS.md` for area `project`, or
  `.agents/project/<area>/AGENTS.md` for `development`, `testing`, `review`,
  `publishing` or `deployment`. Commit only additions and differences.
  Put CI reporting in publishing and host procedures in deployment.
- A team can track the same layout in a separate private repository.
  Each clone sets the Git option that the entry point names, with
  `git config --local <option> /absolute/path/to/.agents/project`.
  That directory needs AGENTS.md and must be outside all product worktrees.
  Use one project source. Commit private changes in that repository's own
  change worktree. Keep its contents out of public commits and evidence.
- Use `personal` only for individual preferences. The primary checkout's
  ignored `.agents/personal/preferences.md` applies to all linked worktrees.

Rerun discovery, check the selected guide and run `pnpm run check:instructions`
after staging. Extensions cannot weaken shared safety or approval rules.
