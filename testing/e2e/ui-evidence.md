# Extension build cache and UI review evidence

The extension harness is described in [README.md](README.md#extension-scenarios).

## Extension build cache

- `extension/prepare.ts` starts the namespace without seeding (no extension
  scenario reads seeded accounts) and builds the extension (`build:ext`,
  production mode) with the namespace origin as its server and
  `MEMEX_DISABLE_SENTRY=1`.
- Builds are kept by the hash of their inputs in `.cache/e2e/_build/ext/<hash>`
  (`extension/build-cache.ts`: the web part's inputs of `e2e:ns build`, plus
  the origin and publishable key). A match is reused, and
  `.cache/e2e/<ns>/extension` links to it. The newest 8 stay.
- `E2E_EXTENSION_DIR=<build>` loads another build, and
  `E2E_EXTENSION_PROFILE_SUFFIX=<name>` gives a run its own profile (and
  account), so two builds can run against one namespace at once.

## UI review evidence

A scenario that reaches a state worth reviewing marks it with the `evidence`
fixture (web and extension `test`, `evidence.ts`); without `E2E_EVIDENCE`
the call does nothing:

```ts
await evidence.capture("ribbon-open", ribbon.notesWithCount(2)); // notes-tab.e2e.ts
```

The workflow of a fix (extension scenarios):

1. **Reproduce, then capture before.** Run the regression scenario on the
   unfixed code, where it fails:
   `pnpm run ui:evidence before <files> [--grep <title>]`. Its captures are
   the branch's "before" set, kept in `.cache/e2e/evidence/<branch>/` (outside
   Git) until the pull request is merged or closed.
2. **Fix, then capture after.** After each fix iteration, and for the review:
   `pnpm run ui:evidence <files> [--grep <title>]` captures this checkout as it
   is and pairs each picture with the stored before by scenario, state, width
   and theme.
3. **Compare.** `.cache/ui-evidence/<name>/evidence.md` is the before/after
   table for the PR description.

```sh
pnpm run ui:evidence before scenarios/extension/signed-in/notes-tab.e2e.ts
pnpm run ui:evidence scenarios/extension/signed-in/notes-tab.e2e.ts
pnpm run ui:evidence <files> [--base origin/main] [--name <n>] [--widths 1280,390] [--themes light,dark] [--grep <title>]
pnpm run ui:evidence prune   # stores of gone branches and merged or closed PRs
# One run by hand (web or extension), this checkout only:
E2E_EVIDENCE=.cache/ui-evidence/mine E2E_EVIDENCE_WIDTH=390 pnpm run e2e:ns run <ns> <files>
```

- A capture waits for the locator, then for each theme (`E2E_EVIDENCE_THEMES`)
  switches `prefers-color-scheme`, waits until every `data-memex-theme`
  element shows it and finite animations end, and saves
  `<dir>/<scenario>/<state>.<width>.<theme>.png` with a line in
  `manifest.jsonl` (scenario, test, state, theme, width, ref, scale, crop and
  measurements). The folder must be outside Git or git-ignored; nothing is a
  baseline.
- Pictures are small, to save the tokens of the agents that read them. A
  capture with a locator keeps only that element (with an 8 px margin), at
  0.75 CSS pixels per image pixel: 540p of the 1280 x 720 desktop viewport,
  and the 390 px phone width at 0.75. Use `{ scale: 1 }` only when the change
  needs it: lines of 1-2 px (borders, outlines, focus rings, dividers), close
  colours, or small text that is itself the subject. Never below 0.75: text
  blurs and thin lines vanish. `{ layout: true }` keeps the whole viewport,
  only for a state about page layout.
- The numbers are in the manifest: for the target and each
  `{ measure: { name: locator } }` element, its box and its computed
  padding, gap, borders, outline, radius, colours and font, per theme. A
  reviewer measures from these numbers and uses the picture for the look.
- `E2E_EVIDENCE_WIDTH` sets the viewport for the whole run (1280 x 720, or
  390 x 844 below 600 px), so the flow reaches each state at that width. It
  emulates no touch.
- The store records each run with its scenario, width, themes, `--grep`,
  commit and result, also a run that captured nothing. Only a scenario and
  width that no stored run covers runs on the base: the merge base with
  `--base`, whose extension build comes from the build cache or a temporary
  export of its files (`git archive`, then `pnpm install` and `build:ext`,
  with this checkout's Vite env files; no second Git worktree). Its captures join the store, so the base runs once per branch.
  A changed merge base does not capture again: the table marks a before
  taken on a commit that does not contain the current merge base as "older
  base"; run `before` again when that change matters.
- The table lists the runs with each test's status, then per state a row per
  width and theme: the before with its source (`stored` or `captured now`)
  and commit, and the after, or `N/A` with the reason (not reached, not in
  the stored before run, no before stored). The command exits 1 when an after run failed;
  a failing before or base run is what a regression scenario shows. For a
  desktop-only surface, such as the in-page sidebar, which does not open in
  a 390 px window, pass `--widths 1280` and state the 390 px cells as N/A.
- The head's scenarios drive the base build, so a base whose flow differs
  (for example its sign-in) fails at that step; its cells read "not reached
  in the stored before run".
- Only extension scenarios: one namespace serves one web build, so a web
  base cannot run beside the head. For a web scenario, run it by hand with
  `E2E_EVIDENCE` on the unfixed code and again after the fix.
