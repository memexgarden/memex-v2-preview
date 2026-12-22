# Changes from the template

`template-version.json` records the source repository and last template commit.
Follow `sync-template` for [command order](../../scripts/sync-template.ts).

1. Run `pnpm run template:sync plan --target <full SHA>`. It fetches template
   `main`, rejects commits outside it and pins the approved commit in
   `template-sync-target.json` inside the Git directory without changing source.
   Without a target it keeps the pin or pins fetched `main`. Finish at a clean
   checkpoint before changing targets.
2. Review the first-parent groups before Swamp runs `apply`. Each merge shows
   title, available `## Intent`, action counts and individual commits. Direct
   commits appear separately. `apply` uses topological commit order. `skip`
   takes individual IDs. Inspect each commit before omission. Keep needed fixes
   and their prerequisites.
3. Apply, install and run local checks. `apply`, `verify` and `finish` retain
   the pin across conflicts and restarts. `finish` refetches to confirm
   membership and checks ownership before committing lockfile changes and
   version. It records the final head beside the target. Only CI can verify that
   new head.
4. When authorized, publish with `pnpm run pr:ship`. Ready pull request CI
   verifies that head. `pnpm run template:sync verify evidence` and the
   compatibility command `verify browser` read
   [CI evidence](ci.md#draft-publication-and-readiness) via the same
   authenticated `gh` calls as `pnpm run pr:ready evidence`. Neither runs E2E or
   writes source. Pending, stale, failed or unverified skipped runs cannot pass.
   After source or lockfile changes repeat `finish` and CI.

Commit order can cause silent differences. `finish` stops on changed, missing or
extra `templateOwned` files against the pin, except `ownPaths` and intentional
omissions such as removed examples. Restore with
`git checkout <commit> -- <path>` and commit, or ask a person to
[take ownership](#paths-that-a-project-takes-over).

### Rules of one project

Sync preserves the [project and personal layers](../../.agents/core/AGENTS.md#instruction-layers).
`AGENTS.md` also loads optional `docs/agents/project/rules.md` via bare import. Add
`@AGENTS.md` to any `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` in or
above the working directory that prevents automatic loading. Claude Code before
2.1.277 requires that import. Codex follows the instruction to open the file.
Both ignore missing project rules.

### Exact versions

Exact dependency, Node, pnpm and TypeScript pins make builds reproducible. They
do not dictate host versions. Checks compare project pins with each other. Sync
follows the latest Node LTS patch and newest TypeScript major passing
`pnpm run check`. Document host or tool constraints and resolve conflicts to
retain required older pins. Keep `.nvmrc`, `engines` and `devEngines.runtime`
equal. Sync reports updates to removed packages without reinstalling them.

### Swamp

[Swamp](https://github.com/swamp-club/swamp) runs `workflows/` commands in
order. Manual script execution works without an account. For Swamp, install
once, sign in even for local runs and work from the repository root.

```sh
curl -fsSL https://swamp-club.com/install.sh | sh
swamp auth login
swamp workflow run sync-template
```

After fixing a failure run `swamp workflow resume sync-template --run <run id>`.
`swamp workflow history get sync-template` reads ignored `.swamp/` history.
`.swamp.yaml` supplies the repository ID and `telemetryDisabled: true`.
Telemetry would send account-linked commands, workflow and step names, timings
and errors.

### Files that come from the template

Change [`templateOwned` files](../../scripts/template-paths.json) upstream
first. Projects keep their documents under `docs/agents/project/`. Only a person
can change project-owned `personOnly` files. The same guards protect files such
as [reversals](README.md#reverse-a-decision).

Claude Code asks before protected edits. Codex refuses and describes the change.
Trust Codex hooks initially and after `.codex/hooks.json` changes. The guard
skips the template itself and active sync conflicts.

After the first project push configure GitHub.

```sh
gh variable set TEMPLATE_MAINTAINERS --body "<login>,<login>"
gh label create template-change-approved --color 0e8a16 \
  --description "A maintainer approved a change to a file from the template"
```

The project "Template-owned files" check requires a listed maintainer as author
or label approver. Without the variable all protected changes fail. A push that
changes the protected diff removes the label. Merges and rebases keep it unless
adjacent lines change. The check skips the template itself. The log links
affected files.

GitHub Free may permit merges despite failures. Where supported, require "CI
passed", "Template-owned files" and "Agent review" on `main`. Also require
[PR intent](ci.md#pull-request-intent) after installation. Do not require other
`ci.yml` jobs or path-filtered workflows. Skipped jobs can count as passes and
filtered workflows can stay pending.

### Lint rules of a project

Keep `.oxlintrc.json` and `lint/` intact. For stricter rules use a second run
with root `.oxlintrc.project.json`. Disable defaults as shown so the second run
respects existing overrides. Register project plugins outside `lint/` under
`jsPlugins`.

```json
{
  "plugins": [],
  "categories": { "correctness": "off" },
  "jsPlugins": ["./lint/stack-plugin.ts"],
  "rules": {
    "stack/vendor-imports": [
      "error",
      {
        "vendors": [
          {
            "packages": ["stripe"],
            "allowedIn": ["^features/[^/]+/services/"],
            "where": "a Service implementation"
          }
        ]
      }
    ]
  }
}
```

Add this root script for `pnpm run check`.

```json
"check:project-lint": "node lint/run-oxlint.ts -c .oxlintrc.project.json server client common"
```

Run oxlint only through `node lint/run-oxlint.ts`, also in a project's own lint
script and in a lint of changed files. It keeps the template's policy that a
warning fails lint.

Only a person changes root `lint.project.json`. Agent review reports each
change. Optional keys add to defaults and cannot remove values. Unknown keys,
including `vendors`, fail.

- `roles` adds directories globally. `rolesByFeature` targets one feature.
- `srcRootFiles` permits extra entry files. `compositionFiles` permits
  cross-feature imports and construction.
- `sharedFeatures` permits universal imports of features that depend only on
  `core` and `api`. `sharedRoles` permits same-role cross-feature imports.
- `coreServiceFeatures` lists features with a
  [Core Service](code-architecture.md#core-services) of the project. Storage and
  Service classes of other features may depend on its interface. Those of a
  listed feature may depend only on the Core Services in `core`. Handlers and
  transactions still take only the template's Core Services.
- `noCacheRoutes` lists browser writes without cache changes and reasons. It
  extends `lint/api-route-lists.json`. Use `externalCaller` middleware for
  service-only routes.
- `localLoads` records reasons for
  [local server loads](ui-server-data.md#where-server-data-lives).
- `rawDialogs` records justified legacy coss dialogs or drawers. Remove obsolete
  exceptions or lint fails. Use [responsive dialogs](ui-components.md#dialogs)
  for new work. `responsiveDialog` customizes the suggested import only.
- `storageContracts: true` lets a feature use another feature's Storage outside
  a transaction. The owner publishes a `<Name>StorageInterface` in its
  `types.ts`, and the consumer selects the methods it calls with
  `Pick<<Name>StorageInterface, ...>`. Whole collections and Storage classes
  stay private.
- `removedNames` bans reuse. `effectSourceRoots` adds repository-relative
  directories outside workspace `src/` to
  [`pnpm run check:effect`](effect.md#the-check).

### Paths that a project takes over

For replaced or deleted paths only, a person runs one interactive command at a
time.

```sh
pnpm run template:sync own server/src/features/core/database/ "D1 on Workers"
```

For multiple paths use `own <path> <path> -- "<reason>"`. This commits
`ownPaths` and reasons. A trailing slash covers a directory. Use directories for
files that may move. File entries do not follow renames. Review new paths in
`plan`.

Leave small edits for Git to merge. Guards treat owned paths as project files.
Sync omits all fixes. `plan` lists omissions per commit and `finish` counts them
without comparison. Never claim sync scripts, path lists, secret checks,
ownership checks or their workflow, or `.agents/hooks/`.

Only a person can manually edit `template-version.json`. Maintainer review rules
apply. To restore coverage, copy the template version first, then remove the
entry. Sync never replays skipped edits.

### Old black box tests of a project

Follow `sync-template` for retained Playwright specs. Only
`testing/e2e/scenarios/` counts. `check:black-box-coverage` rejects `legacy`
entries and ignores `black-box-tests/`. `testing/black-box-tests` checks
`testing/e2e/` and `screens/`. Add `black-box-tests` to `roles` and
`sharedRoles` for legacy directories and shared page objects.

`client/playwright.config.ts` searches `src/features` so `pnpm run test:browser`
includes old specs. To schedule them separately, keep `testDir` at
`src/features/core/tests/browser` through sync conflicts. Put legacy runs in
`client/playwright.legacy.config.ts` and call `test:browser:legacy` from the
schedule. Override `projects` and `workers: 1` when spreading `baseConfig`.
`check:types` covers `playwright.*.config.ts`.

The editable `browser-test.ts` fixture and component library specs live in
`core/tests/browser/`. Only that browser directory permits `server/testing`.
Keep `*.screens.ts` in feature `screens/`.

Projects can change cron or delete `.github/workflows/black-box-schedule.yml`.
The file is in no list of `template-paths.json`, so sync merges template changes
to the call of `black-box-suite.yml` and keeps the project's cron lines. A
project that deleted the file keeps it deleted. A conflict in a changed `jobs`
block stops `apply`. Keep the
[permissions and secret](ci.md#black-box-workflows) that the call needs. Only
the suite declares concurrency.

### Rename of the workspace roots

Three commits change the layout. `apply` restarts with new rules, substitutes a
local `git mv` commit for the template move of `frontend/` to `client/` and
`backend/` to `server/` including project files, then applies reference and
package name changes. Old plans omit this move. Sync maps historical paths
before comparison and `finish` commits updated `ownPaths`.

Update listed project-owned references, including `pnpm --filter`, and commit
before `verify check`. Already renamed projects get no move or list.

### Old sync checks

Remove obsolete `template:check-scripts` and `template:sync` checks when syncing
current scripts. The ownership workflow protects sync scripts.
