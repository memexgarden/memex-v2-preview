# Sync source

Follow the [repository instructions](../../../AGENTS.md) for development and
testing. Use its [source selection](../../../AGENTS.md#sync-source) on the
intended base to identify one upstream, its branch, the recorded commit and
the applicable source guide. Use the project's name for the update. Never
infer upstream from the publishing destination, repository visibility or a
shortcut's name. If the source is ambiguous, ask before fetching.

## Check before new work

Check afresh before every new change, including standing instructions.
[Fast mode](fast-mode.md) postpones this check until hardening.
Do not start another check when resuming the same work, publishing or
entering the change workflow from a sync.

1. Verify the configured source. Run
   `git ls-remote --exit-code <source> refs/heads/<branch>`. If the tip
   matches the recorded commit, continue immediately.
2. Otherwise fetch that branch, confirm its tip and verify that the recorded
   commit is its ancestor. Report an unreachable source, missing record or
   divergent history as unverified. Never assume the project is current.
3. Explain pending updates briefly and recommend updating first. Unless the
   person already chose, wait for their choice to update or defer. Deferral
   leaves the version record, exclusions and any running sync untouched.
   A check alone never authorizes applying changes.

## Apply an update

1. Resume a running sync in its original worktree with its pinned target.
   For a new update use a clean, dedicated linked worktree. Follow the
   repository's setup instructions and pin the approved upstream revision.
2. Follow the selected source guide for planning, application, conflicts and
   verification. Inspect incoming changes and preserve local behavior.
   Respect the source's ownership and omission rules. Stop for unresolved
   intent. Keep project and personal instructions separate from shared rules.
3. Fix failures and repeat affected checks. Let the sync command record
   the verified version. Reload instructions, run `pnpm run check:instructions`
   and load review before handoff.
4. Summarize changes, decisions and remaining blockers. Keep the update
   local until publication is requested. Follow the repository's publishing
   workflow and any source-specific evidence requirements. Once integrated,
   recheck the updated base before starting the requested feature.
