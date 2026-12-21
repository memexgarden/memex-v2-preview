# Test coverage

Follow [risk-based selection](../../../docs/agents/testing.md#choose-the-test-by-risk).
Default to `setupLogicTest` with real internals for UI paths. Reserve unit
tests for stateless functions and backend entry tests for paths without UI
Logic. No file pairing or numeric quota applies. Use visual checks for
cosmetic changes.

A functional fix includes a [focused regression](../../../docs/agents/testing.md#functional-bug-fixes).
Reproduce, add or update the check, fix the cause and verify. Report any
blocked reproduction.

Every stable user workflow needs black box coverage. After changing a
feature missing from `testing/e2e/black-box-coverage.json` or marked
`unstable`, ask the person to confirm named workflows and stability.
Skip repeat questions while the relevant issue remains open.

- For stable workflows, use `write-black-box-test` and record `covered`.
- For unstable or unsigned workflows, reuse or file a beads issue.
  Record `unstable` and the issue ID.
- Report missing or unstable coverage warnings and open `black-box-failure`
  issues on `main` from `pnpm run check` or `pnpm run pr:ready` directly
  to the person. Continue the task.

## Checks

- After TypeScript changes run `pnpm run typecheck` and `pnpm run lint`.
  Run focused tests such as
  `pnpm run test:feature src/features/<feature>/<file>.test.ts`.
  This builds common and server first.
- Run `pnpm run build` after changes to compiled code or package exports.
- Run `pnpm run check` locally before pushing and before reporting
  completion.
  It runs `ci:checks`. Select application tests separately. Follow the
  [black box testing rules](../../../docs/agents/testing.md#browser-tests)
  for affected scenarios. A full local browser suite is optional.
  See [scheduled runs](../../../docs/agents/ci.md#black-box-workflows).

Use [integration tests](write-integration-test.md) for cross-layer changes
and [black box tests](write-black-box-test.md) for user workflows.
