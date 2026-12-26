# Tooling And Search Agent Instructions

Use this file for repo discovery, source searches, Browser plugin checks, and DevTools decisions.

## Gate

1. Search with scoped `rg` in the relevant source folders first. Broaden only
   on purpose, and say why.
2. Never search build output (`dist/`, `build/`, `node_modules/`,
   and the others below). Search tests and fixtures only
   when the task involves them.
3. Never read `client/src/features/icons/services/generated-icons.ts`.
4. Use the Browser plugin for routine local checks. Turn on Chrome DevTools
   MCP only for protocol-level inspection, and turn it off after.

## Waiting and background work

- Run long commands such as `pr:ship`, `review:local`, `e2e:ns`, tests and
  builds as background tasks. Wait for completion notifications from tasks
  and subagents.
- Use `watch_pull_request` for GitHub CI and merge queue events.
- Never poll with shell `sleep`. Do not use `uptime` or other load checks
  to decide when to start a job. Machine locks queue heavy local jobs
  automatically when all slots are in use.

## Search Scope

- Use scoped `rg` commands before broad searches.
- For implementation work, search only relevant source directories such as `client`, `common`, `server`, `client/touchpoints/mobile`, and `docs`, narrowing paths further whenever possible.
- For writing or fixing tests, include the relevant test, fixture, mock, or snapshot paths.
- For audits, migrations, public API changes, or cases where scoped searches miss needed context, broaden the search deliberately and state why.
- Do not grep build output directories: `dist/`, `build/`, `out/`, `coverage/`, `.turbo/`, `.vite/`, `.next/`, `.output/`, or `node_modules/`.
- Do not grep fixtures unless the task explicitly involves fixtures, test data, parser edge cases, or a failing test points there.
- Do not grep tests during normal implementation discovery unless the task involves tests, preserving existing test behavior, or investigating a test failure.

## Browser, Local Checks And Benchmarks

- Prefer the bundled Browser plugin for routine local frontend checks: opening `localhost`, clicking UI flows, taking screenshots, and inspecting rendered DOM state.
- Run Playwright/Chrome benches and automated browser checks with `headless: true`; never open a visible foreground Chrome window unless the user must sign in (and say so first).
- Reproduce bugs and run local UI checks against the local backend and this worktree’s preview URL with a freshly signed-up local test account; start the local stack yourself without asking. Never ask the user to log a production account into a test browser (only interact read-only with an already-signed-in `:3002` prod-mode session when explicitly approved for large-library perf checks).
- Report timing/benchmark measurements in a history table: one column per round, newest left, `—` where unmeasured, column header with date/time and what changed, and the same metric across columns (note other metrics separately). Show `%` change vs. the worst (slowest) round as `baseline`, computed separately for cold and warm rounds per row.
- Keep raw Chrome DevTools MCP disabled by default.
- Enable Chrome DevTools MCP only when the task needs Chrome DevTools Protocol-level inspection such as exact network request or response shapes, headers, console logs from an authenticated Chrome profile, extension service worker state, or browser-only request failures.
- To enable DevTools MCP for a debugging session, run `~/.codex/bin/codex-devtools-on`, then restart Codex or open a new thread.
- When done, run `~/.codex/bin/codex-devtools-off` to remove the MCP registration and terminate lingering helper processes.
