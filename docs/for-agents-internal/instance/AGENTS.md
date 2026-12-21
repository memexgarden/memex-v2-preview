# Instance of Memex

For a repository that has `memex-version.json`: a self-hosted or open-source
copy of Memex that its owner changes, usually with agents. Memex itself has no
`memex-version.json`, so this leaf does not apply there.

## Gate

1. Each product change is a customization. Project and personal instructions are separate. Add or update its entry in
   `customizations/` in the commit that makes the change, as the
   [Memex change workflow](../../../.agents/core/development/memex-change.md) guide
   says. Stage the change and entry, then run `pnpm run memex:sync check-log`
   before committing. It checks the index against the recorded upstream.
2. Each active customization has a black-box check that proves its intended
   outcome. Run `pnpm run memex:sync check-change <id> ...` while developing.
   Shipping repeats affected checks after integration. The
   [testing leaf](../../agents/testing.md) rules for data and databases still
   hold.
3. Update the instance from Memex only with the
   [`sync-memex`](../../../.agents/core/development/sync-source.md) guide. Never
   skip a Memex commit. When a Memex change and a customization's intent
   cannot both hold, halt the sync for the owner. Only the owner runs
   `memex:sync decide` and `memex:sync skip`, in a terminal.
4. Never edit a migration that already ran; add a new one.
5. Every other gate of the root `AGENTS.md` holds, as it does for Memex.

## Instruction ownership

Follow [Save a rule](../../../.agents/core/development/memex-change.md#save-a-rule)
for standing instructions. On initialized forks, edit hooks and staged
checks guard the root instructions, core guides, built-in skills and shared
task gates. Sync and publication compare core files with the recorded
upstream commit. A project rule cannot exempt a core edit.

## Why the change log

Instances diverge from Memex in ways that Memex cannot foresee. A sync
replays each Memex commit and stops at each one that does not apply cleanly.
A diff shows what the owner changed; only the entry says what the change is
for, what it relies on and what must stay true. With that, the agent can tell
a conflict of lines, which it weaves, from a conflict of intents, which the
owner decides.

## Where things are

- `memex-version.json`: the upstream URL and branch, the last Memex commit of
  the instance, the owner's skips and decisions, and the checks of a sync.
- `customizations/`: one JSON entry per customization.
- `scripts/memex-sync/`: the sync (`pnpm run memex:sync`).
- Start an instance: `pnpm run memex:sync init --upstream <url> --branch <branch> --commit <SHA>`
  with the Memex commit that the copy started from. Stage the generated
  files, then log each existing difference that `check-log` lists.
