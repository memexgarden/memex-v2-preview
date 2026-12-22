# Memex agent instructions

Start here for every task, including delegated work.

1. From the product root run `node scripts/dev/memex-instructions.mjs <areas>`.
   Pass the relevant areas as separate words. Use `development testing` when
   building a feature, `review` before handoff, `testing review publishing deployment`
   to publish and `deployment` to install. Include every applicable area.
   Omit the arguments to discover all guides when unsure.
2. Read the listed files in order and follow their applicable links. Repeat
   when changing checkout, entering another phase or after an update.
   A missing configured guide blocks work. A fresh clone needs no setup.
3. [Shared rules](.agents/core/AGENTS.md), the
   [Memex addendum](.agents/memex/AGENTS.md) and the gates of their guides always apply.
   Project instructions can add requirements and set configurable defaults.
   Personal preferences apply within those limits. Respect deeper folder
   rules in scope. Never infer team policy from the deployment provider.
   Keep private instructions and local paths out of public artifacts.

## Workflows

- [Install Memex](.agents/core/deployment/install-memex.md) for a new installation.
- [Add a feature](.agents/core/development/add-feature.md) for new functionality.
- [Memex change workflow](.agents/core/development/memex-change.md) for a change, preview,
  persistent instruction or publication. Each new change needs its own
  linked worktree and branch.
- [Sync Memex](.agents/core/development/sync-source.md) for upstream updates to a fork.

## Sync source

- **Sync Memex** for every Memex-derived project. Use `upstream`, `branch`
  and `commit` from the base's `memex-version.json`, even when it also has
  template metadata. Follow the [Memex procedure](.agents/core/sources/memex.md).
  For an uninitialized fork identify the actual Memex source, branch and
  last common commit from Git history for the check. Complete
  [instance setup](docs/for-agents-internal/instance/AGENTS.md#where-things-are)
  in the update worktree before replay. Never infer core status from a
  missing instance record.
- **Sync template** only when maintaining Memex core itself. Use `template`
  and `commit` from the base's `template-version.json` against template
  `main`. Follow `.agents/core/sources/template.md` when supplied by the
  template. Earlier template versions keep the [procedure](.agents/skills/sync-template/SKILL.md)
  in the internal template shortcut. Never run template sync on an instance.

## Custom instructions

Standing rules default to project extensions. The Git option for private
project instructions is `memex.projectInstructions`. When maintaining Memex
upstream, first follow any instruction ownership policy in the active
project guide. Only explicitly personal preferences go in the personal
layer. Follow [saving a rule](.agents/core/development/memex-change.md#save-a-rule)
before writing. Never persist one-off requests. Never edit this file, core
guides or built-in skills to customize a fork. Only upstream changes shared
instructions. Explain any conflict with mandatory rules before saving.

## Feature implementation

Follow [Memex feature development](docs/for-agents-internal/new-feature/AGENTS.md)
for application layers, content types and integration requirements.
