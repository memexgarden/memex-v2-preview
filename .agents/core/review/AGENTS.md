# Review

- Report each `REVIEW` line of the [rendering benchmark](../../../docs/agents/testing.md#rendering-benchmark)
  in the task thread. The flags do not block.
- Report each failed Agent review finding. Fix only valid findings.
  Never rerun to seek a different result. After pushing a fix, reply with
  its commit and passed checks. Resolving line conversations is optional.
- Only configured maintainers can approve eligible findings. Explain each
  rule, quoted text and effect of approval first. The owner can approve
  by ID or kind in the task thread. For the GitHub integration run `pnpm run review:approve <IDs>`
  with the owner's GitHub login only for approved findings. This updates
  the CI review or saves local approval for sign-off. On GitHub reply
  with IDs and the approval source. Never edit the master comment manually
  or check a box to report a fix.

For UI use [UI review](ui-review.md) and the [performance checklist](ui-performance-checklist.md).
For review feedback follow [PR comments](leaving-pr-comments.md).
