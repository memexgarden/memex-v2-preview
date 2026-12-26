# Babysit a pull request

Read the root instructions for testing, review and publishing. Follow
[monitoring and review](../../../docs/agents/agent-scripts.md#monitor-a-pull-request).
Handle existing events first. Watch a ready request without changes.

Use the [publication steps](../development/change.md#publish-this-change)
through review and readiness. The shipping commands select
[draft CI or local checks](../../../docs/agents/ci.md#draft-ci-or-local-checks).
Add `--local` or `--remote` only when the person or the project guide chooses.
After exit code 2 wait for draft CI, then repeat the same command. Follow the
project's additional requirements.

Verify each finding against source. Commit in-scope fixes in the original
worktree and repeat the applicable checks and publication step for the new
head. Report refusals and preserve approvals. Watch the latest revision
through its merge gate. Merge or deploy only within the requested scope.
