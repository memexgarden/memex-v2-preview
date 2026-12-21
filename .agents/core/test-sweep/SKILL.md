---
name: test-sweep
description: Coordinate a Memex V2 test-suite cleanup until the unified Vitest CI command passes. Use when the user asks Codex to get Memex V2 tests clean, fix failing tests, sweep the suite, make test suites pass, or run an autopilot testing recovery in a Memex V2 repo.
---

# Test Sweep

Use this skill to coordinate a disciplined Memex V2 test cleanup. The master agent owns scope, failure grouping, subagent handoffs, review, and final verification. Failure investigation and narrow fixes should default to subagents when subagents are available.

## Required Setup

Start in the Memex V2 repo root. Verify with:

```sh
pwd
git branch --show-current
test -f vitest.config.ts
test -f package.json
```

Before changing files, read and follow:

- `AGENTS.md`
- `docs/agents/testing.md`
- `docs/for-agents-internal/validation/AGENTS.md`
- Any deeper `AGENTS.md` that applies to files touched during the sweep.

Restate the task and success conditions before edits. The core success condition is: `pnpm run test:ci` passes, and after it first turns green, `pnpm run test:ci` is rerun once and still passes.

## Commands

Authoritative full test gate:

```sh
pnpm run test:ci
```

Dry discovery/count without executing test bodies:

```sh
pnpm exec vitest list --config vitest.config.ts --json --staticParse
```

Filtered project runs for local reproduction and fast inner-loop iteration only:

```sh
pnpm run test:ci --project app <file-or-name-filter>
pnpm run test:ci --project backend <file-or-name-filter>
pnpm run test:ci --project mobile <file-or-name-filter>
pnpm run test:ci --project app -t '<test name pattern>'
```

Use the unified runner as the source of truth. Filtered commands are a scalpel for one failure group; they are never proof that a project or suite is complete. Do not use broad separate workspace test commands such as `pnpm run test:ext`, `pnpm run test:backend`, or `pnpm run test:mobile` during the sweep. Do not use any `:human` test command.

Keep type checks, lint, and full CI checks separate unless the user explicitly asks for CI/typecheck cleanup too.

## Hard Rules

- Run broad full-suite commands only after the user asked for this test cleanup and any repo-required confirmation has been satisfied.
- Use `pnpm run test:ci` for the aggregate gate; use `--project`, file filters, and `-t` filters only to reproduce and iterate on a known failing file, test, or root-cause group.
- Never mark a project, suite, or failure group complete from a filtered command. Completion only comes from a clean aggregate `pnpm run test:ci` pass.
- Do not lose the aggregate failure set. Track which failures remain after each broad rerun, and keep the unified failure set as the maintained task state instead of separate per-suite queues.
- After any fix touching shared code, shared mocks, fixtures, test setup, public behavior, or cross-project utilities, rerun `pnpm run test:ci` before moving to another failure group.
- Prefer fixing tests to match the current product flow, assertions, mocks, fixtures, and setup. Assume tests are stale unless evidence strongly shows application behavior is functionally broken.
- Do not weaken production RLS, schema constraints, public interfaces, or architecture to make tests pass.
- Do not use fallback implementations unless the user explicitly approves that approach.
- Keep changes to the smallest diff needed to make failing tests correct for current behavior.
- Log every production-code fix separately from test updates. Include only fixes where there is concrete evidence application behavior was broken, not merely changed.

## Unified Test Workflow

1. Confirm the user requested a test cleanup.
2. Run dry discovery if useful to confirm project coverage and estimate scope.
3. Run `pnpm run test:ci` once to capture the current failure set.
4. Record only failing files, failing test names, error messages, and likely shared root causes. Do not investigate passing tests.
5. Group failures by project and likely root cause.
6. If failures share one cause, fix that shared cause first and rerun the narrowest filtered command that covers the group as a local check.
7. If failures are unrelated, spawn one subagent per failing file or failure group by default.
8. Review each subagent result. Apply only justified fixes and avoid speculative cleanup.
9. After a filtered command passes for a fixed group, rerun `pnpm run test:ci` to refresh the aggregate failure set before declaring the group resolved or moving on when shared surfaces changed.
10. Repeat until `pnpm run test:ci` passes.
11. Rerun `pnpm run test:ci` once more after first green.
12. Handoff with exact commands, results, changed files, Application Fix Log, assumptions, prerequisites, residual risks, and anything not verified.

## Subagent Contract

Send each subagent a narrow assignment:

- Unified command and filtered command to use; state that the filtered command is only for reproduction/iteration and the aggregate command remains the completion gate.
- Exact failing test name, failing file, or failure group.
- Relevant failure output only.
- Applicable AGENTS files to read.
- Instruction to prefer test/harness/fixture updates unless application breakage is proven.
- Requirement to report any production-code fix separately with evidence.

Subagents should investigate and propose or implement a targeted fix for only their assigned failure. The master agent coordinates conflicts, shared fixes, reruns, and final verification.

## Application Fix Log

Maintain an Application Fix Log throughout the sweep. For each production-code change, record:

- file path
- failing test or command that exposed it
- evidence that application behavior was functionally broken
- summary of the fix
- verification command that passed afterward

If there are no production-code fixes, explicitly state that the log is empty in the final handoff.

## Notes

- The app AI-chat liveness gate in CI is a subset of app tests; the full app project in `pnpm run test:ci` covers it.
- The Cloudflare transcription test script may be a no-op in some repo states. Verify current `package.json` before treating it as an active suite.
- Exact `vitest list --json` can be slow because it imports/transforms tests. Prefer `--staticParse` for lightweight discovery, then rely on `pnpm run test:ci` for real verification.
