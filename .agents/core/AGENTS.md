# Memex core instructions

Start at the [repository entry point](../../AGENTS.md). Paths in commands and code spans are relative to the product checkout.

## Always

- Question-first: a question asks for an explanation, a diagnosis, tradeoffs or deliberation, not permission to change files. Do not edit, run mutating commands, write implementation plans or start work from a question unless the person asks you to implement, fix, change, apply or execute. When a prompt mixes both, answer first and pause; ask when the next step is unclear. Run non-destructive read-only diagnostics (guarded prod reads, `EXPLAIN ANALYZE` of reads, measurements) without asking first, including in delegated briefs.
- Be brief. Answer directly; expand only when asked or when the task needs it.
- Put each decision you ask the person for in the thread itself, so they never have to look it up. Never ask only by ID ("approve F19?"): state the item (a review finding: its ID, file:line, rule and what it says), the options, what each one changes and your recommendation. For a decision about UI, embed screenshots of the exact section concerned, cropped to it, one per option or state (`![label](/abs/path.png)`); a description or a file path alone is not enough.
- No fallback implementations for features or fixes unless the person confirms that approach. When the primary approach is blocked on a decision or fallback, stop, explain the blocker and the tradeoff, and wait. For clear in-scope fixes and fixable build/release blockers, fix and carry on to delivery instead of ending with "still open, should I?" or "untraced".
- Make the smallest diff that satisfies the request: no extra features, refactors, abstractions, cleanup or UX changes unless asked. Report unrelated issues separately.
- Never re-implement what the repo has. Search for the established implementation first and match its API and patterns.
- Use Effect for each new async operation the application owns. When a change alters what an existing Promise operation does, convert it to Effect in the same change. Do not copy nearby Promise code: it is old. Change only the affected operation, and wrap its Promise dependencies lazily where it calls them. Comments, formatting, type-only edits, renames and unrelated synchronous changes do not count. When it needs a separate risky change, name the blocker and link a follow-up issue in the pull request (existing work only). [Code architecture](../../docs/agents/code-architecture.md#effect-for-async-work) has the rule, `pnpm run check:effect` checks it.
- Keep local (`--mode local`), self-hosted and hosted versions the same by default, and as similar as possible everywhere else. Only diverge when no shared option exists or avoiding divergence requires major work — stop and ask with the tradeoffs first, and flag OS-forced differences.
- Do not build custom components, libraries, or infrastructure when a well-run, battle-tested, resource-conserving external option exists; evaluate the cost, maintenance and fit of adopting one. Follow the approval policy below.
- Tests follow [risk-based selection](../../docs/agents/testing.md#choose-the-test-by-risk): a requested change gets the tests its risk calls for, a fix a focused regression, without asking. Cosmetic changes use visual checks.
- No HTML explainers or new documentation files unless asked; explain in the reply. Keep internal notes and one-off scripts git-ignored, never tracked.
- Use [install-memex](deployment/install-memex.md) for setup and [Memex change workflow](development/memex-change.md) for changes. Before editing, give each new change or sync its own linked worktree and branch. Resume it for revisions and delegates. Keep other worktrees.
- Unrelated changes in the tree belong to someone else: never revert them, and work with them where they overlap your files. Never rewrite HEAD (`git reset`, `git commit --amend`) on a shared branch; check `git log -1` first and fix your own commit with a new commit on top.
- `client-side` is not a synonym for `frontend`. Web, extension and mobile runtimes have frontend and background parts: presentation behaviour belongs in frontend `logic/`, other application behaviour in background modules behind their typed interface.
- Do not edit a file that `templateOwned` in `scripts/template-paths.json` lists, unless `ownPaths` in `template-version.json` lists it (for example `client/src/features/core/ui/coss/`, `registry/`, `docs/agents/ui-components.md`). Only maintainers working on the upstream project use template maintenance tools.
- Use `pnpm`. Apply the approval policy below before adding dependencies or changing shared UI.

## Writing

Use ASD-STE100 Simplified Technical English and [unslop](writing/unslop.md) for all prose, including replies and comments. Check code, documentation, commands and reliable sources before you ask. Ask only for decisions or facts that need the person.

## Approval policy

- Default to explaining routine implementation choices at handoff. Reuse existing parts first. If necessary, add a narrowly scoped project composite or a backwards-compatible option on a project-owned part. Preserve existing callers, accessibility, tokens and interaction patterns. Never hand-edit generated or template-owned parts.
- For a new production package or project component change, follow the active project's approval rules. When the project leaves the choice open, respect the person's preference to ask first or summarize afterwards. With neither configured, summarize routine changes including their rationale. Specific approvals required by a tool or applicable guide still apply.
- Ask before a breaking change, changing a shared default, creating a new design pattern or incurring a new cost. Keep all database, publication, provider and human-only approvals. Never silently weaken a check.

## Every task

1. Find your work type in the tree below. Obey its gate before the first edit and read its one leaf document. When several types apply, obey each of their gates.
2. For a non-trivial task, restate the task and its success conditions before you change files. Stated acceptance criteria are binding; otherwise infer the minimum set and state it. When ambiguity could change the result, ask.
3. Implement only the requested behaviour.
4. Validate as [validation](../../docs/for-agents-internal/validation/AGENTS.md) says. For a cosmetic-only change, say that you skipped validation on purpose.
5. Verify the outcome and applicable checks before handoff. Report assumptions, prerequisites, evidence, gaps and risks.

## Decision tree: what work are you doing?

**UI work** (components, styling, layouts, pages, lists, dialogs, forms, any `.tsx` or `.css` in `client/`) → leaf [`docs/for-agents-internal/ui-components/AGENTS.md`](../../docs/for-agents-internal/ui-components/AGENTS.md). STOP. Before any edit:

1. Open the matching [UI pattern](../../docs/agents/ui-patterns.md) and its gallery example, then capture the existing states. Find the part for your need in the "Find the part" table of the leaf, open the in-repo usage it names and copy that wiring. Nothing fits there → follow the lookup order in `docs/agents/ui-components.md`.
2. Use the real component with its stock props, variants and sub-parts inside its own root (for example `ComboboxItem` inside `Combobox`). Never copy a component's class strings onto plain elements, and never hand-build a control that a part supplies (option rows, comboboxes, menus, tabs, dialogs): look-alike markup loses keyboard, focus and accessibility behaviour.
3. Use layout classes only on shared parts. Follow the approval policy for project-owned extensions. Never fork the design system for one screen.
4. Use only stock tokens: no new colour, size, radius, shadow, spacing, bracket value, CSS file or CSS-in-JS.
5. When no part fits, follow the approval policy and the component matrix. Do not approximate.
6. Keep `.tsx` components presentation-only: render props and subscribed values, wire events to Logic methods. No `useState`, handlers, selectors or derived calculations in components. The frontend logic gate applies to every component.
7. Update optimistically via `executeTask` and revert only affected state on failure ([optimistic UI](../../docs/agents/optimistic-ui.md)); capture every async failure in the error system and show it at the place of change (frontend logic gate, rule 7).
8. Follow [Before handoff](../../docs/agents/ui-patterns.md#before-handoff) before calling UI work ready, including changes without a PR. Capture both themes as 540p element crops and at 390 px with touch. Check performance and run focused black-box scenarios for changed workflows.

**Frontend logic** (UI Logic classes, LogicPlugins, background modules, content scripts, global UI state, Services, Storage) → leaf [`docs/for-agents-internal/frontend-logic/AGENTS.md`](../../docs/for-agents-internal/frontend-logic/AGENTS.md) (holds the full UI Logic rules).

1. `useLogic({ LogicClass, deps, inputs })`: deps are a plain object compared by value; changing values and callbacks go in `inputs`, read through `this.currentInputs` and `onInputsChange`. Never push inputs from a component or an effect.
2. No `useMemo` or other manual memoization in product code. React Compiler is not a correctness mechanism.
3. Render reads only `useLogicState` state, props and arguments: never `logic.state`, a Logic getter, a snapshot getter (`getSnapshot()`, `getState()`) or `useUIContext().globalState`.
4. An effect only keeps something outside React in step, with an `// Effect: <outside thing>` comment directly above it. Handler logic goes in a Logic method.
5. Async Logic work checks `this.signal.aborted` after each `await`, but a user's write finishes even after unmount (Rule W).
6. UI Logic reaches persistence only through a background module and Storage, and outside APIs only through a Service. A Logic never depends on another Logic.
7. Capture every async failure in the error system (`errorHandling.events.emitDetached({ type: 'captureError', error, options: { context, errorClass } })` in UI Logic, `services.errorHandling.captureError(...)` in background, `captureBackendSentryException(...)` in backend) and show it to the user (`executeTask` only records state).

**Planning or adding a feature** (also a new content type) → leaf [`docs/for-agents-internal/new-feature/AGENTS.md`](../../docs/for-agents-internal/new-feature/AGENTS.md).

1. Restate the request and acceptance criteria: product behaviour, checks and tests by risk.
2. Search for an existing implementation and reuse it.
3. Put each piece in its layer and feature folder; no direct cross-feature imports.
4. Each part you touch also obeys its own gate here (UI, frontend logic, backend).
5. A new content type follows the content type checklist from its first step.

**Bug hunting or a root-cause fix** → leaf [`docs/for-agents-internal/bug-fix/AGENTS.md`](../../docs/for-agents-internal/bug-fix/AGENTS.md).

1. Find the root cause before you change code; a change that only hides the symptom is a fallback.
2. No fallback, retry, swallowed error or default value that hides the failure without the person's approval.
3. Capture a caught failure that stays operationally important to Sentry; still show it to the user.
4. Fix only the reported bug, with the smallest change; report other bugs separately.
5. Reproduce it with a [focused regression](../../docs/agents/testing.md#functional-bug-fixes) that fails first, then fix the cause.

**Refactor** → leaf [`docs/for-agents-internal/refactor/AGENTS.md`](../../docs/for-agents-internal/refactor/AGENTS.md).

1. Refactor only when asked, and keep behaviour the same unless asked otherwise.
2. Change and validate in small steps; do not grow past the stated scope.
3. Do not spread legacy patterns; use narrow types, not `as unknown as`.
4. Keep existing tests passing unchanged.

**Testing** → leaf [`docs/agents/testing.md`](../../docs/agents/testing.md); UI end-to-end tests: [`testing/e2e/AGENTS.md`](../../testing/e2e/AGENTS.md).

1. Test by risk. Run focused black-box checks for changed user workflows during development.
2. Never synthetic data in expectations.
3. Run the tests the change created or affected; a full suite only on request plus a second confirmation.
4. Never `:human` scripts; never the production database (tests add and delete accounts).
5. Never weaken production RLS, schema, interfaces or architecture to pass a test.

**Code review, pull requests, agent review** → leaf [`docs/for-agents-internal/review/AGENTS.md`](../../docs/for-agents-internal/review/AGENTS.md).

1. Review against the gates of the work types the diff touches; report, do not change code unless asked.
2. New UI and substantial changes require a fresh `ui-review` subagent before handoff. Follow [Memex review instructions](../../docs/agents/ui-patterns.md#before-handoff) for evidence and the narrow cosmetic exception.
3. “Publish this change” requests local checks and review, a draft pull request where supported, a merge commit and configured deployment. Respect narrower requests. Open pull requests only on request. Never push directly to the destination unasked.
4. Follow [publication](development/memex-change.md#publish-this-change) and the configured project gates. Verify the integrated revision locally. Never bypass repository guards, required reviews or checks.
5. Report each finding of the agent review in full in the thread (ID, file:line, rule, the finding's text, your verdict), fix only correct ones, do not re-run for a different result. Only the person accepts a finding: ask with the finding itself, never only its ID.
6. Run the applicable local checks and benchmark. Respect required remote checks and any additional project review requirements.

**Backend, database, migrations, background workers** → leaf [`docs/agents/database.md`](../../docs/agents/database.md).

1. Reset only the local database, and only with `pnpm run db:reset`. Production is protected; never bypass the guard.
2. Follow the deployment owner’s access policy. Keep credentials outside the agent.
3. A schema change → `pnpm run gen:database:types`, with the types in the handoff.
4. Handlers validate and delegate to backend Logic; Services for outside calls, Storage for persistence.
5. A per-user X API call follows the own-keys rule in `server/src/features/twitter/AGENTS.md`.

**Deployment, release, hotfix** → leaf [`docs/for-agents-internal/deployments/AGENTS.md`](../../docs/for-agents-internal/deployments/AGENTS.md).

1. Deploy only when asked, and only what changed in this thread.
2. Follow the active project's deployment procedure where defined. Preserve all provider and database approvals.
3. Use the verified deployment target and its approved tools. Keep provider credentials outside the agent.

**Instance of Memex** (a repository with `memex-version.json`: a self-hosted copy that its owner changes; any change there, and each update from Memex) → leaf [`docs/for-agents-internal/instance/AGENTS.md`](../../docs/for-agents-internal/instance/AGENTS.md).

1. Each product change is a customization: add or update its entry in `customizations/` in the same commit (Memex change guide). `pnpm run memex:sync check-log` passes before you commit.
2. Each active customization has a black-box check that proves its intended outcome. Writing it is part of the change.
3. Update from Memex only with the [sync guide](development/sync-source.md). Never skip a Memex commit; halt for the owner when a Memex change and a customization's intent cannot both hold. Only the owner runs `decide` and `skip`.
4. Never edit a migration that already ran; add a new one.

**Search, tooling, repo discovery, browser checks** → leaf [`docs/for-agents-internal/tooling/AGENTS.md`](../../docs/for-agents-internal/tooling/AGENTS.md).

1. Scoped `rg` in the relevant source folders first; never build output; tests and fixtures only when the task involves them.
2. Browser plugin for routine checks; Chrome DevTools MCP only for protocol-level inspection.

**Delegating to a subagent** (writing a brief) → leaf [`docs/for-agents-internal/delegation/AGENTS.md`](../../docs/for-agents-internal/delegation/AGENTS.md).

1. Use the brief template in the leaf.
2. Paste the gate of each work type the task touches from this core guide, word for word. Include applicable project rules without publishing private details. Never paraphrase or weaken it ("or similar", "or exactly their classes", "where possible").
3. Tell the subagent to open this file and its leaf document before its first edit.
4. A report that does not start with a `Read:` line naming those files and the in-repo usage it modelled on is not done; send a new brief.

Read any applicable folder-level `AGENTS.md` before editing.

## Coding standards

- Write a comment only for what the code cannot say: the reason for a choice, a constraint that other code relies on, or what breaks when the code changes. This applies to JSDoc also. When a comment only repeats the name, the types or the next line, delete it.
- A file may not go over 20,000 bytes, and a larger file may not grow. When a change touches a source file over that limit, shrink it by moving a cohesive part to a new file in its own commit first (`pnpm run check:touched-file-size`). Never run `check:file-size --update --accept-growth`: only the person accepts growth. Growing config/manifest files (not source code, e.g. `template-version.json`) may be marked `linguist-generated` in `.gitattributes` with a one-line comment without asking (note it in the handoff).
- [Writing code](../../docs/for-agents-internal/writing-code.mdx) has the other conventions, and [code architecture](../../docs/agents/code-architecture.md) the layers.

## Project documentation

- [`docs/agents/README.md`](../../docs/agents/README.md) lists the reference documents and says where to add information.
- A document in `docs/agents/` says how the system works and why. Keep work status in the project’s configured tracker.
- When a change makes a fact in a document wrong, correct that document in the same change.

## Issue tracking

Track work in beads with `pnpm exec bd`. Follow [issue tracking](issue-tracking.md) before the first `bd` command.

## Instruction layers

`node scripts/dev/memex-instructions.mjs` lists the active guides in read order. [Custom instructions](../../EXTENDING.md#custom-instructions) has the core, project and personal layers and where a standing rule goes.

## Supporting guides

Open the relevant guide as part of the task. Keep the three public entry points in the root instructions.

- [Commits](publishing/make-commits.md) before each commit.
- [UI end-to-end checks](../skills/ui-e2e/README.md) when a visible workflow changes.
- [Android development](run-android-dev-device/SKILL.md) for device setup.
- [Test suite recovery](test-sweep/SKILL.md) only for an explicit sweep.

## Repo map

- Workspaces (`pnpm`): `client` (web app and Chrome MV3 extension), `server` (cloud functions and database logic), `common` (shared code and generated database types), `client/touchpoints/mobile` (package `mobile`, Expo wrapper around the web app), plus `server/services/railway/provider-runtime` and `sdk` (npm package `memex-sdk`).
- Other folders: `docs` (Mintlify docs), `scripts` (utility scripts), `patches` (dependency patches in `patchedDependencies` of `pnpm-workspace.yaml`), `server/functions` (function entry points and `functions.json`), `server/database` (migrations, seed data and the local database config).
- The template component gallery is `/components`.
- Put shared code in `common`. Code in `client` and `common` runs in browsers: it never imports `server` or Node built-ins (lint checks this). Keep server-only code in `server`. Use the Node version in `.nvmrc`; `pnpm run` and `pnpm exec node` select it.
