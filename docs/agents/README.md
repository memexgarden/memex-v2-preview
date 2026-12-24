# Agent documentation

This directory holds the reference documents for coding agents that work on
Memex. The root `AGENTS.md` is the entry point: it loads the [shared instructions](../../.agents/core/AGENTS.md),
the [Memex addendum](../../.agents/memex/AGENTS.md) and optional project and
personal instructions. Keep it short.

## Documents

Most documents here come from the template. `templateOwned` in
`scripts/template-paths.json` lists the ones that Memex does not change, and
`ownPaths` in `template-version.json` lists the ones that Memex owns. The
documents in `project/` belong to Memex alone (`personOnly` in
`scripts/template-paths.json`), and only the person approves a change to them.

- [Reversals](project/reversals.md): the template decisions that Memex
  reverses everywhere (RX-01 to RX-03).
- [Review exceptions](project/review-exceptions.md): the places in the code
  that break a UI or React rule on purpose (RX-04 to RX-12).
- [Server layout](project/server-layout.md): where server and provider runtime
  code lives, the entry points and the extra roles in `lint.project.json`.
- [Client runtimes](project/client-runtimes.md): what a client touchpoint holds,
  the App provider, Background calls, and which boundaries are Services.

- [Code architecture](code-architecture.md): the layers, the class roles, and
  where code belongs. Read before changing code in any workspace.
- [UI Logic in React](ui-logic.md): how a component owns and observes a UI
  Logic.
- [Server data in UI Logic](ui-server-data.md): where server data lives in the
  frontend, and how a global plugin loads it.
- [UI components](ui-components.md): the shared components, the theme, and the
  rules for UI.
- [UI patterns](ui-patterns.md): Memex UI compositions, spacing, and visual
  verification before handoff.
- [UI style guide](ui-style-guide.md): the tokens and classes of each coss
  part, generated from coss.
- [Optimistic UI](optimistic-ui.md): change state before the async work, and
  correct failures at the place of the change.
- [Keyed saves](keyed-saves.md): actions on the items of a list that run at the
  same time.
- [Database](database.md): the backend, migrations, and the protected
  production database. Read before changing a table or a migration.
- [Testing](testing.md): when tests are written, what they contain, and how to
  run them. Read before writing or changing a test.
- [UI end-to-end tests](e2e-testing.md): the rules of the suites in
  `testing/e2e/`.
- [Decisions](decisions.md): the choices of Memex and their reasons.
- [Automated release pipeline](release-pipeline.md): what a merge into `main`
  ships, the ledger and the setup.
- [Mobile release pipeline](release-pipeline-mobile.md): over-the-air updates,
  store builds and the local mobile review.
- [CI](ci.md): what the checks of a pull request do, and why. Read before
  changing `ci.yml`.
- [Daily black box suite](black-box-suite.md): the full suite on `main`, its
  keys, its cost and its report.
- [Agent review](agent-review.md): the review of each pull request by models,
  its sign-off, and its secrets.
- [Template sync](sync.md): how Memex takes later changes of the template.
- [Beads](beads.md): the issue tracker and how to join it.

`docs/for-agents-internal/` holds the documents that only Memex has: one
`AGENTS.md` for each other type of work, which the [Memex addendum](../../.agents/memex/AGENTS.md) routes to,
and guides on single topics, such as
[writing code](../for-agents-internal/writing-code.mdx).

## Where to add information

Do not describe what the code does. The code and its comments do that. Record
only what a reader cannot get from the code:

- A rule for each task goes in the [working rules](../../.agents/core/development/working-rules.md),
  which the boilerplate owns. A rule that only Memex needs goes in the
  [Memex addendum](../../.agents/memex/AGENTS.md).
- A rule about layers and class roles goes in
  [code architecture](code-architecture.md).
- A rule about tables, migrations, or production data goes in
  [database](database.md).
- A rule about tests goes in [testing](testing.md).
- A choice with its reason goes in [decisions](decisions.md).
- A rule for one type of work goes in its `AGENTS.md` in
  `docs/for-agents-internal/`.
- Unfinished work goes in beads, not in a document.

Add information to an existing document. Make a new document only when the
person asks for one, and add it to the list above in the same change.

When a change makes a fact in another document wrong, correct that document in
the same change. Do not write that one document is correct where two
documents disagree, because the other one then stays wrong.

### Reverse a decision

When a rule of the template is wrong for Memex, first ask the person if the
template must change. When only Memex needs the change, record it in
[reversals](project/reversals.md) with its reason and the person who approved
it.
