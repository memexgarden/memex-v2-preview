# Memex addendum

This file adds to the [shared instructions](../core/AGENTS.md), which are the
same as in the boilerplate. It holds only what is specific to Memex. Forks get
it with each update from Memex.

## Sources and layers

- Memex has two update sources. Memex takes updates from the boilerplate, and
  a fork takes updates from Memex. The [sync source](../../AGENTS.md#sync-source)
  section says which one applies.
- This repository is public. Rules of one team or one fork go in the fork's
  `.agents/project/` or in a private repository, never here.
  [Custom instructions](../../EXTENDING.md#custom-instructions) explains the layers.

## Product rules

- Keep the local, self-hosted and hosted versions the same. Differ only when
  the operating system forces it or a shared solution needs major work. Then
  stop and ask first.
- `client-side` does not mean `frontend`. The web app, the extension and the
  mobile app each have frontend and background parts. Presentation goes in
  frontend `logic/`. Other behaviour goes in background modules behind their
  typed interface.
- Workspaces import only from `common`, never from each other. Memex does not
  use the `import type` exception for `server/api` in the shared instructions.
  [Code architecture](../../docs/agents/code-architecture.md#common-workspace)
  has the decision.

## Guides by type of work

Read the guide before your first edit. Its gate is binding. When more than one
type applies, read each guide.

- UI: [UI components](../../docs/for-agents-internal/ui-components/AGENTS.md)
- UI Logic, background modules, content scripts, Services and Storage:
  [frontend logic](../../docs/for-agents-internal/frontend-logic/AGENTS.md)
- A feature or a plan: [new feature](../../docs/for-agents-internal/new-feature/AGENTS.md)
- A new content type: [content type checklist](../../docs/for-agents-internal/adding-content-types-checklist.mdx)
- A bug: [bug fix](../../docs/for-agents-internal/bug-fix/AGENTS.md)
- A refactor: [refactor](../../docs/for-agents-internal/refactor/AGENTS.md)
- Backend, database, migrations and workers: [database](../../docs/agents/database.md)
- X API calls: [own-keys rule](../../server/src/features/twitter/AGENTS.md)
- Tests: [testing](../../docs/agents/testing.md)
- Checks before handoff: [validation](../../docs/for-agents-internal/validation/AGENTS.md)
- Review and pull requests: [review](../../docs/for-agents-internal/review/AGENTS.md)
- Releases: [deployment](../../docs/for-agents-internal/deployments/AGENTS.md)
- A repository with `memex-version.json`: [instance](../../docs/for-agents-internal/instance/AGENTS.md)
- Installation: [install Memex](../core/deployment/install-memex.md)
- Search, tools and browser checks: [tooling](../../docs/for-agents-internal/tooling/AGENTS.md)
- A brief for a subagent: [delegation](../../docs/for-agents-internal/delegation/AGENTS.md)
- Android device setup: [Android development](../core/run-android-dev-device/SKILL.md)

Read the `AGENTS.md` of a folder before you edit in that folder.

## Repo map

- `client`: web app and Chrome extension. `client/touchpoints/mobile` is the
  Expo app around the web app.
- `server`: cloud functions and database logic. `server/functions` has the
  entry points. `server/database` has migrations and seed data.
  `server/services/railway/provider-runtime` is its own package.
- `common`: shared code and generated database types.
- `client/touchpoints/sdk`: the npm package `memex-sdk`.
- `docs`: the public Mintlify docs, and the agent guides.
- `patches`: dependency patches that `pnpm-workspace.yaml` lists.
