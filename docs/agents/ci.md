# CI

## When it runs

`.github/workflows/ci.yml` runs on ready pull requests, [merge groups](#merge-queue)
and pushes to `main`. On drafts, the `remote-babysit` label starts "Draft CI"
on the current head and later pushes. Other labels cannot cancel it or
replace "CI passed".

## Draft CI or local checks

Run `pnpm run pr:ship` for a draft or `pnpm run pr:push` for a new commit on a
ready pull request. The latter returns it to draft before pushing. Both add
the label. On exit code 2, wait for Draft CI to pass on that commit, then
repeat the command. It runs project checks and agent review locally and
rechecks Draft CI before sign-off and marking ready. Wait for ready checks
before merging.

Public repositories with labelled drafts use Draft CI. Otherwise, or with
`--local`, checks and review run locally in parallel. `pnpm run pr:ready mode` prints `remote` or `local`.
`scripts/ci-inputs.project.json` reserves `appTests`, `browser` and `liveStart`
for GitHub (`hostedOnly`). Fast checks include `check:effect`. Only unlabelled
drafts need the separate `effect-check.yml` workflow.

On customized instances, `pnpm run memex:sync check-publish` checks the change
log and runs affected black-box checks after integration. The
[change guide](../../.agents/core/development/memex-change.md) uses local
checks on public forks without hosted CI.

## Local review locks and rendering passes

Worktrees share one `ci-local-project` lock across active `local-mobile-review`
and rendering benchmark runs so neither competes for CPU or pollutes benchmark
timings. Skips take no lock. Wait messages name the owner. Locks live in
`/tmp/memex-machine-locks` on POSIX (`%TEMP%\memex-machine-locks` on Windows)
or `MEMEX_MACHINE_LOCK_ROOT`. Waiters reclaim locks after the owner dies or the
owner file is missing for 30 s.

[Automatic measurements](testing.md#rendering-benchmark) are off. When enabled,
the same base, head and rendering inputs reuse the summary and `REVIEW` lines
in `.cache/render-benchmark/passes.json`. Set `RENDER_BENCHMARK=fresh` to measure
now. An operator skip needs `RENDER_BENCHMARK=skip` and `RENDER_SKIP_REASON`.

Set `RENDER_BENCHMARK=ci` to require and reuse the latest Draft CI Linux job
for this PR and head. It prints the run URL when the artifact matches local
inputs, and fails when verified evidence is missing.

## Instruction checks

`pnpm run prepare` installs the shared Git hooks from a primary or linked
checkout. It preserves custom hooks and custom hook paths. When using your
own hooks, run `node scripts/dev/memex-instructions.mjs --check-index`
before committing, including deletion-only changes.

`pnpm run check:instructions` runs in the fast checks. It rejects personal
files and checks which repository owns project guides. On an initialized
fork it compares core instructions in the index with the pinned upstream
commit. Keep that Git object available in the checkout used for checks.
[Custom instructions](../../EXTENDING.md#custom-instructions) describes the
extension locations.

## Jobs

- **Checks** runs `ci:checks:fast` without lint (`MEMEX_CHECK_CONCURRENCY=4`,
  `MEMEX_HEAVY_CHECK_CONCURRENCY=4`, `MEMEX_SKIP_LINT_IN_FAST_CHECKS=1`), while
  **Lint (ci-client)** and **Lint (ci-workspace)** run `scripts/checks/lint.sh`
  directly (with `check:ui` on `ci-workspace`). Checks cover
  types across the app, its tests, the client build configuration, the UI
  end-to-end scenarios, the SDK, scripts, agent hooks and lint plugins, plus
  multi-threaded React Compiler coverage, generated agent plugins, coss CSS,
  vendor source, template paths, the black box coverage manifest,
  [file sizes](#file-sizes) and [unused code](#unused-code). Lint runs the React
  Compiler rule only for the mobile app and the test files, which
  `check:react-compiler` does not cover. [UI patterns](ui-patterns.md) describes
  the separate visual review and evidence required in UI pull requests.
  Locally, `ci:checks:fast` runs each root `check:<name>` and
  `check:<name>:tests` script, two at a time, including `check:lint`, and prints
  each script's output as one block. All scripts run even after an earlier
  failure. Scripts with another second part (such as `check:ext:watch`) do not
  run, and `:tests` typechecks already cover app, server and mobile sources. The
  `ci:checks:fast` regex and `scripts/ci/left-out-checks.mjs` list exclusions
  and must match (`scripts/ci-check-selection.test.ts`).
- **Script tests** runs `test:scripts` across two parallel shards (`1 of 2` and
  `2 of 2`), starting the heaviest test file first.
- **Build the test backend** builds stale `runtime` and `web` parts in parallel
  one time, and saves the build under a key of the hashes of both parts. The
  browser tests and live start wait for that build. The backend test shards use
  it when it exists. Otherwise they build only the `runtime` part, which takes
  seconds, and do not wait. The job does not run when a build with that key
  exists, or when the browser tests and live start already passed. One exception is a push to `main` without a cache of the
  backend programs. The job then saves only those. On the
  first attempt of a run, the job first restores the newest build of the same
  runtime part, or else of the same platform, and builds only the parts whose
  hashes differ (`staleParts` in `testing/e2e/scripts/namespace-build.mjs`).
  With `--no-old-parts`, the build deletes the older folders of each part, so a
  restored cache does not grow. A push to `main` saves its build also when the
  tests do not run again, because a pull request can restore only its own
  caches and those of `main`. The same job saves the native programs of the
  backend when `main` has no cache of them, and the React Compiler results of
  the web build. Pull requests, distribution builds, staging artifacts and the
  rendering benchmark (when enabled) restore those results, so they compile only
  changed files. When the build job failed, its re-run builds from clean. Before
  the save, the job fails when the hashes in the build are not the ones in the
  key. The steps are in the local action `.github/actions/test-build`, and a
  change to it runs the test jobs again.
- **Distribution builds** builds the extension, the mobile JavaScript bundles,
  the Obsidian plugin, the provider runtime, the SDK and the agent plugins. It
  builds only those whose inputs differ from the base branch, two at a time,
  without credentials. `scripts/ci/build-distributions.mjs` holds the inputs
  and commands. To make the same selection locally, run
  `node scripts/ci/build-distributions.mjs --base "$(git merge-base origin/main HEAD)"`.
  The job does not run when nothing changed or when the same inputs passed
  before. The test build covers the web app and the backend, and the release
  workflows build the native iOS and Android apps.
- **Tests** and **Backend tests** run `test:app`. Eight client shards, three
  `server-unit` shards, one `mobile-provider` shard and five `Backend tests`
  shards start immediately after `plan`. The `Backend tests` shards partition the
  stack-backed server tests across five isolated backends without the web app
  (with serial files on shard 5). `scripts/ci/test-weights.json` balances the
  shards, and `record-test-weights.mjs` refreshes it. A local `pnpm run test:app`
  still runs all suites.
- **Browser tests**, **Live start**, and **Browser tests and live start** run
  three parallel browser shards (`test:browser --shard=1/3` through `3/3`,
  `E2E_WORKERS=2`, cached Chromium via `.github/actions/playwright-cache`) and
  `test:live-start` in parallel against clean backends. The **Browser tests and
  live start** gate job (`browser`) waits for all four, fails if any fails,
  saves pass markers only on full success, and keeps the head commit job name
  expected by `scripts/pr-ready-evidence.ts` and
  `scripts/ci/browser-skip-blocked.sh`. `scripts/ci/browser-scenarios.mjs` lists
  the scenarios and why each runs without a provider key.
- **Rendering benchmark** measures the dashboard at 1280 and 390 px when
  a pull request changes a rendering input. The job saves the results as
  an artifact. A layout error, an invalid run or an incompatible baseline
  fails the job. A `REVIEW` flag alone does not fail it. The baseline comes
  from Linux. On a Mac, returning to the top of the dashboard can trigger
  style recalculation flags at either width even on unchanged code.
  See [benchmark settings](testing.md#rendering-benchmark).
- **CI passed** fails unless each job passed, or was skipped for files that
  already passed.

When a maintainer marks a labelled draft in this repository ready, CI can
reuse **Checks**, **Lint** and **Rendering benchmark** together. The latest CI
run for that PR and head must be a successful draft run. Those jobs and
**CI passed** must have passed on the same merge commit. A change to the base or
head, a missing result, a fork or a manual rerun makes them run again.
When the benchmark runs, its evidence stays with the draft run. The ready run
reports **CI passed**.

Each job except "Checks", "Lint" and "Rendering benchmark" has a hash of the
files that it reads. When a job
passed for the same hash before, it does not run again.
`scripts/ci-inputs.ts` comes from the template, and
`scripts/ci-inputs.project.json` adds the files of Memex. To run each job
without its earlier result, re-run all jobs of the run.

## Contributor check

`pnpm run pr:check` (`scripts/pr-check.ts`) is the one command for a
contributor before a pull request. It needs no AI login, sign-off, private
credential or deployed app. Its base is the merge base with the default
branch of the `upstream` remote, or of `origin` without `upstream`, after a
fetch, and each check gets it in `MEMEX_PUBLISH_BASE`. It selects jobs with
the input rules of `scripts/ci-inputs.ts`, as `pr:ship` does, but it ignores
`hostedOnly`: the app tests, the browser tests and the live start run when
their inputs changed. It also runs Gitleaks with the version, checksum and
options of `secret-scan.yml`. It stops at the first failure and prints each
job that did not apply.

The command runs on macOS and Linux, also for a change of the mobile app. The
fast checks have the types and lint of the app, and `test:app` has its unit
tests. From `ci:local:project` it runs the rendering benchmark when enabled, the
customization checks of an instance and the import check of the share receptor.
After those it builds the affected distributions, as the hosted job does.
It does not run the [local mobile review](release-pipeline-mobile.md#local-mobile-review),
which needs a Mac with Xcode, a simulator and provider keys. When the branch
changes an input of that review, the output says that a maintainer still runs
it. The output also names the agent review. A new part of `ci:local:project`
fails `scripts/pr-check.test.ts` until `pr:check` runs it or names it.

`pr:ship` and `pr:push` stay the maintainer commands and run all of
`ci:local:project`. "Build staging component artifacts" is not a required check
and does not run.

## Pull requests from forks

All public pull request checks run on GitHub's runners (`CI_RUNNER` and
`BLACK_BOX_RUNNER` are `ubuntu-latest`). A fork gets a token that can only
read and no secret. The repository setting asks a maintainer to approve the
workflows of a first-time contributor. Later pull requests of that person run
at once. This approval only starts the checks and does not accept the change.
Unlabelled drafts run Gitleaks and `effect-check.yml`. Ready pull requests and
drafts with `remote-babysit` run `ci.yml`, which includes `check:effect` (and
`effect-check.yml` skips `remote-babysit` drafts). Hosted agent review is off
(`AGENT_REVIEW` is `off`).

[Contributing](../../CONTRIBUTING.md#what-happens-after-you-open-it) describes the
review for the contributor. A maintainer:

1. Accepts the intent of the change, or explains why not.
2. Runs the agent review locally with their own models after the required checks
   pass, and the [local mobile review](release-pipeline-mobile.md#local-mobile-review)
   when `pr:check` names it.
3. Posts one consolidated review that separates required fixes from
   suggestions, and checks the fixes again. The single round waives no check.
4. Can offer to finish leftover mechanical fixes with the consent of the author.
   The commits keep their author, and a new pull request links to the original.
   Questions of design or scope go back to the author.
5. Approves the last commit and adds the pull request to the merge queue.

## Merge rules

The ruleset "main: checks" protects `main`. It requires a pull request, the
[merge queue](#merge-queue), and the checks "CI passed" and "Gitleaks" from
GitHub Actions on its last commit. The branch does not have to be up to date
with `main`, so pull requests do not wait for each other. `pr:ship` and
`pr:push` merge `main` only when the branch conflicts with it, because each
merge voids the review and the checks of the head. The ruleset blocks force
pushes and deletion. Nobody can bypass it.

No approval is required. The ruleset "main: review" asked for one, and it is
off since 24 December 2026. The merge queue refuses a pull request without a
required approval, also when a maintainer can bypass that rule. Only the
organization owners, the maintainers, can write to the repository, so only they
can add a pull request to the queue. GitHub does not ask for a review of a pull
request of another person. A maintainer reviews its last commit before adding
it to the queue. Maintainers can merge their own reviewed changes without a
second maintainer.

The checks do not prove that an external pull request is safe. The workflows
of a returning contributor run with no approval, and a pull request can change
a workflow so that a job with the name of a required check passes. A
maintainer reads each workflow change of an external pull request before
adding it to the queue.

## Merge queue

The merge queue of GitHub tests a pull request together with the latest `main`
and the pull requests ahead of it, on a temporary branch. `ci.yml` and
`secret-scan.yml` run there on `merge_group`. A failed pull request leaves the
queue, and the others continue. The agent review does not run again, so it does
not see a problem that exists only in the combination.

The queue waits for each required check of `main`. A new required check needs
`merge_group` in the triggers of its workflow first. `merge-queue.yml` comes
from the template and reports the checks that judge only the pull request.

Add a ready pull request after its checks pass:

```sh
gh pr merge <number> --match-head-commit <reviewed commit>
```

Do not use `--admin`. It asks for a direct merge, and nobody can bypass the
queue. The queue always makes a merge commit. The pull request is merged only
when the queue finishes, so confirm its state before a deployment or a cleanup.

## File sizes

A large file fills the context of an agent and hides how much its parts depend
on each other. `check:file-size` stops a new file over 20,000 bytes and the
growth of a larger one. `scripts/baselines/file-size.json` has the accepted
sizes. Oliver accepted the sizes of 2026-12-13, because a split of each file at
once is a refactor of the whole application.

So that the files still get smaller, a branch that changes a large source file
must reduce it, and `check:touched-file-size` fails when it does not. The check
skips moves with no change, generated files, files of the template, and the few
settings files that a tool reads whole, which the script lists. When a
config/manifest file (not source code, such as `template-version.json`) trips
the limit as entries are added, mark it `linguist-generated` in `.gitattributes`
with a one-line comment without asking and note it in the handoff.

## Unused code

`check:knip` runs Knip on each workspace. It fails for each unused file,
export, type or dependency that `scripts/baselines/knip.json` does not list,
and for each listed finding that is gone. Run
`pnpm run check:knip --prune-suppressions` to remove the gone findings. Only a
person adds findings to the baseline, with `--suppress-all`. A file that a tool
loads by its path needs an entry in `knip.jsonc`, next to the name of that
tool.

## Tests that do not run here

A job of `ci.yml` gets no secrets, because it runs the code of the pull
request. A test that needs a provider key therefore cannot run in it.
`scripts/ci/left-out-tests.mjs` lists each hook and backend test that is left
out, with its reason. Each job prints its part of that list, and fails when an
entry names a test that does not exist.

Most of the backend tests on that list save a live page by its URL. The server
checks such a page with a model, so the save needs a provider key. A browser
scenario that only needs a saved page uses `saveCapturedPagesFromTwoDomains`,
which sends a recorded copy of the page and needs no key. Saving a page by its
URL, AI search, summaries and chat stay in the full suite.

The full suite runs each day on `main`: [the daily black box
suite](e2e-testing.md#the-daily-black-box-suite).

Three template workflows post to Slack through incoming webhooks. Each one
logs a line and sends nothing when its secret is not set:

- `main-ci-alert.yml` runs after each CI run, and posts when CI fails on a push
  to the default branch. Secret: `MAIN_CI_WEBHOOK_URL`.
- The report job of `black-box-schedule.yml` posts a summary of each scheduled
  full run on `main`. Secret: `BLACK_BOX_WEBHOOK_URL`.
- `repo-activity.yml` posts repository activity. Secret:
  `SLACK_REPO_ACTIVITY_WEBHOOK_URL`.

`MAIN_CI_WEBHOOK_URL` and `BLACK_BOX_WEBHOOK_URL` are organization secrets of
`memexgarden`. `SLACK_REPO_ACTIVITY_WEBHOOK_URL` is a secret of this
repository, because each repository posts to its own channel.

### Repository activity in Slack

`repo-activity.yml` runs `scripts/repo-activity.ts`, which posts to the Slack
channel of this repository for these events only:

- A pull request opens, also as a draft, or reopens.
- A pull request closes. The message tells a merge from a close without a
  merge.
- A release is published.

It is separate from `ci.yml` and does not change it. The workflow uses
`pull_request_target`, so a pull request from a fork also gets a message. That
event gives the job the secret, so the job checks out only `scripts` and
`.nvmrc` from the default branch. It never checks out the code of the pull
request or the release tag.

To set it up, create a Slack app for this repository with the
`incoming-webhook` bot scope. Enable incoming webhooks and select the activity
channel of the project. Save the URL in the Actions secret
`SLACK_REPO_ACTIVITY_WEBHOOK_URL` of this repository.

## Runners

The variable `CI_RUNNER` names the runners of `ci.yml`. Without it, the jobs run
on GitHub's runners. Jobs on self-hosted runners share a disk, so a job that
gets a secret or a token that can write stays on GitHub's runners. The agent
review is such a job, and [its document](agent-review.md) has the details.

## Differences from the template

- Memex splits non-backend app tests across twelve runners (eight client shards,
  three server unit shards and `mobile-provider`) and runs stack-backed server tests
  across five parallel runners that do not wait for the test build.
- On pushes to `main`, `.github/actions/setup-ci-deps` saves two pnpm stores.
  `Checks` saves the full workspace. `Lint (ci-client)` omits provider CLIs
  for client lint and tests. Both use a frozen lockfile and share
  `lockfile-verified.jsonl`.
- [Build jobs](#jobs) rebuild stale backend parts in parallel, verify the
  cache key and save builds and native tools on `main`. They also check
  changed distributions before merge.
- The plan job finds markers with `.github/actions/find-markers`.
- `check:secrets` runs the template's secret check on the commits of the
  branch through `scripts/checks/check-secrets.ts`. That script finds the base
  as the format check does, also from `master`, and fails without one. The
  template's check passes when it finds no `main`.
