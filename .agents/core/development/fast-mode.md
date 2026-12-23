# Fast mode for a new feature

Fast mode gives the person a working prototype sooner. It postpones tests,
reviews and the full check until the person asks to harden the feature.

Use it only when the person asks for fast mode, such as `/add-feature fast`.
Never choose or suggest it because a task is small or urgent. It covers one
feature and its revisions until hardening starts. The next feature uses the
default mode again.

## What to skip

Skip only these steps, also where another guide requires them.

- The [check for template updates](sync-source.md#check-before-new-work).
- New integration, unit and black box tests, and black box runs. This includes
  regression tests for faults in the prototype itself. A fix to code that is
  already on the base branch keeps its regression test.
- `pnpm run check`. Run `pnpm run typecheck` after TypeScript changes and
  `pnpm run lint` once before each handoff.
- The code review, the independent [UI review](../review/ui-review.md) with
  its screenshots, and the
  [performance checklist](../review/ui-performance-checklist.md).

All other rules apply in full. Ask the same scoping questions, including those
about workflows and their stability. Get schema approval. Read the same guides.
Follow the architecture and [UI design](ui-design.md), and build every state,
both themes and the phone layout.

## Record what you skipped

Before the first handoff, file one beads issue with the title
`Harden <feature>`. Give the branch, the base commit, the confirmed workflows
and each skipped step. Add the workflows to
`testing/e2e/black-box-coverage.json` as `unstable` with this issue, also those
that the person calls stable. Update the issue when a revision changes the list.

In each handoff, say that this is a prototype, name the skipped steps and give
the issue ID. Do not say that the feature is tested or reviewed.

## Harden the feature

Start when the person asks to harden the feature, such as
`/add-feature harden`, or to publish it. If they ask to publish, tell them that
hardening comes first, and then do it.

1. Read the issue and resume the worktree of its branch. Do the skipped check
   for template updates.
2. Read the complete diff from the base commit. Remove code from abandoned
   versions of the prototype.
3. Do [Build and verify](add-feature.md#build-and-verify) in full. Write the
   tests for the current behavior and mark each stable workflow `covered`.
   A workflow that is still changing stays `unstable` with a new issue.
4. Run `pnpm run check`, fix the failures and close the hardening issue. Hand
   off as in the default mode.
