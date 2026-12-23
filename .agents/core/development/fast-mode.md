# Fast mode for a new feature

Fast mode gives the person a working prototype sooner. It postpones tests,
reviews and the full check until the person asks to harden the feature.

Use it only when the person asks for fast mode, such as `/add-feature fast`.
Never choose or suggest it because a task is small or urgent. It covers one
feature and its revisions until hardening starts. The next feature uses the
default mode again.

## What to skip

Skip only these steps.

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
`Harden <feature>`. Give the branch, the base commit, each skipped step and each
workflow with the person's answer about its stability. Update the issue when a
revision changes the list. Leave `testing/e2e/black-box-coverage.json` as it is
until hardening. The warning about the missing feature is correct until then.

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
   tests for the current behavior and add the workflows to the coverage file.
4. Run `pnpm run check`, fix the failures and close the hardening issue. Hand
   off as in the default mode.
