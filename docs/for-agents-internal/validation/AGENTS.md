# Validation Agent Instructions

Use this file before handoff after agent-made changes.

## Defaults

- Package manager: `pnpm`.
- Add and run the tests that a change's risk calls for, and a focused regression for a functional fix, as [Testing](../../agents/testing.md) says.
- Validate only files you personally changed, not every modified file in a dirty worktree.

## Shared Checks

- Run type checks, lint and builds only through the `pnpm run` scripts (`validate:touched`, `lint:files`, `check:*`, `lint:*`), never `tsc`, `npx tsc`, `oxlint` or `vite build` directly. The scripts share one run between all callers and answer a type check from a running dev watcher.
- Never run a production build (`build:*`) to verify a change.
- A check that waits is waiting for a run that started after your request. Do not stop it or run the command another way.

## TypeScript Changes

- After changing TypeScript code, do not hand off until the affected checks and tests pass unless the change is cosmetic-only.
- Default touched-file validation:

```sh
pnpm run validate:touched client/src/changed-file.tsx common/changed-file.ts
```

- It checks that each changed JavaScript or TypeScript file over 20,000 bytes got smaller than at the branch point. The check reads the named working files. The pre-commit hook checks the staged versions and also rejects new oversized files.
- It lints the files and runs React Compiler on the touched `.ts`/`.tsx` files. A component the compiler newly skips fails the run: it would lose its memoization without any other error. The components in `scripts/checks/react-compiler-required.json` must always compile; never add their skip to the baseline. The pre-commit hook runs the same compiler check on staged files.
- Add `--ship-gates` or set `VALIDATE_TOUCHED_SHIP_GATES=1` to check instructions in the index, Effect operations in the working tree, and secrets and protected paths in branch commits. These checks can report changes outside the files you named.
- Add `--typecheck` only when the change affects public types, cross-workspace contracts, `tsconfig` or package wiring, generated types, or another broad TypeScript surface.
- Do not run package-wide typechecks repeatedly while work is still in progress. Use focused lint/touched validation during iteration, then run one affected-area source typecheck before handoff when the implementation is complete.
- The regular typecheck commands of the client, server, mobile and common workspaces exclude test files. Run a test file typecheck when the change adds or changes tests, and in CI:
  - `pnpm run check:ext:tests`
  - `pnpm run check:backend:tests`
  - `pnpm run check:mobile:tests`
  - `pnpm run check:common:tests`
- `pnpm run check:script-types` checks the scripts, agent hooks and lint plugins together with their tests, and
  `pnpm run check:provider-runtime` checks the provider runtime with its tests.
- For linting without the validation wrapper, lint only the explicit files you changed:

```sh
pnpm run lint:files client/src/changed-file.tsx common/changed-file.ts
```

## Before review

After you commit, run `pnpm run validate:pre-review` before `pnpm run review:local` or `pnpm run pr:ship`. It compares the branch with the merge base of `origin/main` and `HEAD`. Use `pnpm run validate:pre-review --base <ref>` for another target.

Fix failures in the instruction, file size, Effect, secret and protected file checks. The local check uses the ownership rules at the branch point. Only the pull request workflow can verify maintainer approval. Check each warning at the reported file and line for comments that repeat the code, `console.log` calls and `debugger` statements. Warnings do not fail the check. This command does not start model review.

## Cosmetic-Only Changes

- For changes limited to colors, spacing, sizing, border radius, shadows, typography scale, or other visual constants, do not run tests, typechecks, package checks, or lint commands by default.
- Verify the diff is limited to presentation constants and state that no validation commands were run because the change was cosmetic-only.

## Broad Checks

- Do not run package-wide checks by default for small localized changes.
- Package-wide commands are reserved for broad changes that touch config, shared public APIs, generated types, schemas, or intentional cross-subsystem refactors:
  - `pnpm run check:ext`
  - `pnpm run check:backend`
  - `pnpm run check:mobile`
  - `pnpm run check:common`
  - `pnpm run lint:ext`
  - `pnpm run lint:backend`
  - `pnpm run lint:common`
- Full source-plus-test typechecks are for CI, a change across many tests, or test/typecheck agents:
  - `pnpm run check:ext:all`
  - `pnpm run check:backend:all`
  - `pnpm run check:mobile:all`
  - `pnpm run check:common:all`
- Package-wide commands have a confirmation guard. If a full check is genuinely required in a non-interactive run, rerun with `MEMEX_FULL_CHECK_CONFIRMED=1` and state why focused validation was insufficient.
- Do not use `MEMEX_FULL_CHECK_CONFIRMED=1` just to bypass the guard after routine edits.
- `pnpm run ci:checks` is the exception: `pnpm run pr:ship` and `pnpm run pr:push` run it once for each head that goes to review, so it sets the variable itself.
- If a strict dev watcher is already running for the affected workspace, do not launch duplicate package-wide lint or typecheck commands unless watcher output is unavailable or stale.

## Failures

- If a check fails and you cannot fix it in the same change set, say exactly what failed and why.
