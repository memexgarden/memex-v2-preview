# Memex change workflow

First follow the [root instructions](../../../AGENTS.md) to load the core,
project and personal rules for the target checkout.

The person describes a change and tries a local preview. A separate request
to publish finishes that change. Explain what they can try, what is live and
any decision they need to make. Keep Git and hosting details internal unless
requested or required by the [repository gates](../../../AGENTS.md).

## Check for updates before new work

Follow [Check before new work](sync-source.md#check-before-new-work)
on the intended base before setup or edits.

## Save a rule

Use this route first for requests such as “always do this”, “remember this
for our project”, “add this to the core rules” or “stop requiring this”.
For an instruction-only request skip product startup, preview, feature
logging and deployment. Keep a one-time task constraint in the conversation.

1. Default to the project. When maintaining Memex upstream itself, first
   apply the active project's instruction ownership policy. For a shared
   rule assigned to core, check for conflicts as in step 2, then edit the
   relevant shared guide in a dedicated upstream worktree and follow steps
   5 and 6 there. The extension target command is only for project and
   personal rules. Forks always use extensions.
   Choose `development` for implementation, design
   or dependency rules, `testing` for verification, `review` for handoff,
   `publishing` for merging or release policy and `deployment` for hosting.
   Use `project` for rules that apply everywhere. Use `personal` only for
   explicit individual preferences. Select one home per rule.
2. Load the relevant instructions from the root workflow. Check for an
   existing rule and conflicting requirements. Preserve mandatory worktree,
   architecture, testing, UI, performance, review and safety gates. If a
   request would weaken one, explain the conflict and leave files unchanged.
   Only configure choices those gates leave open.
3. For an unconfigured fork, use steps 1 and 4 of [Start or resume](#start-or-resume)
   to work in a dedicated branch and initialize the fork on first use.
   For an external project use a dedicated worktree of its owning repository.
   A personal preference is local to the primary checkout and never committed.
   Never turn the upstream repository into an instance to store a rule.
4. Run `node scripts/dev/memex-instructions.mjs --target <area>` from the
   product worktree. It prints the one destination, even for a new file.
   For an external repository use that same repository-relative path in
   its change worktree. Stop on a missing configured checkout. Never write
   a private rule into the product. If the owner supplies a private rules
   repository, connect its trusted checkout as described in
   [custom instructions](../../../EXTENDING.md#custom-instructions).
5. Create missing directories and the guide as needed. Write one clear
   rule in the owner's words. Update or remove an existing rule in place
   without duplicating it or disturbing other instructions. No index edit
   is needed. Never store credentials.
6. Rerun discovery for the affected areas and read back the rule. For a
   separate project worktree verify the matching relative file there and
   recheck discovery when the configured checkout receives the change.
   Commit shared and project rules in their owning repository using the
   [commit guide](../publishing/make-commits.md). On a fork
   run `pnpm run check:instructions` with the change staged. Report who the rule
   applies to and whether collaborators have received it. Publishing or
   sharing remains a separate request.

## Start or resume

Keep [one PR per thread](../../../docs/for-agents-internal/review/AGENTS.md#one-pr-per-thread).
Use [completion notifications](../../../docs/for-agents-internal/tooling/AGENTS.md#waiting-and-background-work).
Never poll with shell `sleep`.

1. Identify the intended repository and base from the request, remotes and
   history. Use the latest fetched destination branch for independent work.
   Prefer the owner's configured branch and verify the remote before fetching.
   Respect an explicit base and local prerequisites. Leave unrelated edits
   alone. Check `git worktree list --porcelain` before starting. For a new
   change run `pnpm run memex:change start <short-name> <base>`, then work
   exclusively in the printed directory. A dedicated linked worktree already
   created for this task also qualifies. For revisions or publishing, locate
   the original worktree by branch and diff. Confirm with
   `pnpm run memex:change status`. Never start a second copy of a change.
2. Use the Node version in `.nvmrc` and pnpm in `package.json`. Provision
   missing tools with the machine's user-level version manager where available.
   For product changes run `pnpm run memex:dev` in a retained terminal.
   It installs dependencies and starts local services and watchers with
   worktree-specific ports and data. Keep that process alive during iteration.
   Do not copy hosted environment files or use another checkout's preview.
3. As soon as the app and gateway respond, send the actual clickable URL in
   the first setup update, before implementation. Say that changes here are
   local. Use a fresh local account for flows that need one. For changes with
   no running product surface, run `pnpm install --frozen-lockfile --prefer-offline`
   to reuse local packages. Verify the applicable command or output.
4. Determine whether this is Memex core or an instance. For a personal fork
   without `memex-version.json`, identify the actual Memex upstream and last
   common base from Git history. Follow [instance setup](../../../docs/for-agents-internal/instance/AGENTS.md)
   in this worktree. Record existing differences before adding new ones.
   Ask if the intended upstream or existing behaviour is ambiguous. A core
   contribution needs no instance metadata.

## Make and verify the change

For new functionality use [Add a feature](add-feature.md).
Load `development testing` in the change worktree. Load `review` before
handoff, including when there is no pull request.

- Follow the root gates and relevant leaves. State the observable outcome,
  preserve the project's patterns and keep each change scoped. For an
  instance, record intent and checks [below](#instance-record) as you go.
- Use [UI design](../../skills/ui-design/SKILL.md) and the
  [performance checklist](../../skills/ui-performance-checklist/SKILL.md) during UI
  work. Capture baseline states before editing. Repeat the checklist and
  compare the changed states under [Memex review](../../../docs/agents/ui-patterns.md#before-handoff).
  New or substantial UI needs a fresh [UI reviewer](../../skills/ui-review/SKILL.md)
  against the local commit, even without a hosted review.
- During development create or update focused black-box coverage of changed
  behaviour and run it against isolated local data. Follow
  [UI E2E](../../skills/ui-e2e/README.md) for visible workflows and
  [testing](../../../docs/agents/testing.md) for public API outcomes.
  Run affected instance checks with `pnpm run memex:sync check-change <id> ...`.
  Rerun after relevant edits. Fix failures and run
  [touched validation](../../../docs/for-agents-internal/validation/AGENTS.md).
  Never call a blocked or unverified change ready.
- Use [the commit guide](../publishing/make-commits.md) for local checkpoints.
  Stage the code, checks and instance record together. Run
  `pnpm run memex:sync check-log` after staging on instances. Keep local
  commits private until publication is requested.
- When ready, share what to try at the preview link, what passed and any
  limitations. Invite the person to say “Publish this change”. Keep iterating
  in place. Approval of the design alone does not publish it.

## Publish this change

Load `testing review publishing deployment` in the change worktree.

A request to publish or finalize this change covers the following sequence.
Honor any narrower scope. Inspect the branch, remote review, merged commit
and deployment state before resuming so a retry cannot duplicate a release.

1. Verify the intended destination, permissions, configured release path and
   recovery procedure before remote writes. Read the local
   [installation settings](../deployment/install-memex.md#finish-in-the-memex-ui)
   and cross-check them against the host. A fork publishes to its owner's
   repository. Upstream sync is separate. Use the configured publication
   remote and branch, checking both fetch and push URLs and any existing
   review target. Otherwise use the verified owner's remote and its current
   default branch. Confirm ambiguous destinations before writing. For an
   explicitly local repository use its intended local destination branch.
   Never assume a live target from a repository URL.
2. Finish local commits. Follow the [review
   gate](../../../docs/for-agents-internal/review/AGENTS.md). Fetch the
   destination branch when remote. When the project's shipping command and
   pull request CI check the change, integrate the destination only for a
   conflict or when the change needs something new from it. Otherwise, and
   before `pnpm run publish:verify`, always integrate it. Preserve both
   sides' intent. Where supported, open or reuse a draft review with the
   outcome, checks and safe UI evidence. Follow any project preparation steps
   before pushing. No forge or hosted CI is needed for local verification.
3. After an integration, repeat affected UI, performance and black-box checks
   on the integrated revision. Use the project's required shipping command
   when it performs the same local gates and handles reporting. Respect
   repository hooks requiring a particular command to mark a draft ready or
   update it. Otherwise run `pnpm run publish:verify <base-ref>` with the
   integrated destination ref or local target branch. It runs applicable
   checks, instance checks and code review. Keep the printed evidence local.
   Resolve findings, commit and verify again. Complete required project
   reporting and wait for all required reviews and checks after marking the
   verified draft ready. A failed or missing required integration blocks
   publishing. Never switch to a local-only path to bypass it.
4. Recheck the reviewed head immediately before merging. If it moved, verify
   again. With pull request CI, a moved destination needs no integration
   without a conflict. The [merge
   queue](../../../docs/agents/ci.md#merge-queue) or the push to the
   destination tests the combination. Otherwise integrate a moved destination
   and verify again. Merge through the host with a merge commit pinned to the
   reviewed head, or add it to the merge queue. For local-only repositories
   merge the verified SHA with `git merge --no-ff` in the clean destination
   worktree. Confirm the actual merge parents and tree match the verified
   base, head and tree before deployment. With no deployment configured,
   report the merge as local or repository-only and say nothing went live.
5. Hand the verified merge revision and configured target to the
   [deployment guide](../../../docs/for-agents-internal/deployments/AGENTS.md).
   Follow the active project's deployment instructions for that target.
   Report the verified live link or the last completed stage and blocker.

## Instance record

These records cover product changes. An instance is a copy of Memex that has `memex-version.json`. Memex keeps
changing, and the [Memex replay](../sources/memex.md) guide replays its
commits on the instance. A replay can only keep the owner's change when it
knows what the change is for. So each change of the owner has an entry in
`customizations/`, in the same commit as the code.

### Rules

- Follow the root `AGENTS.md` and each guide that it routes you to. Their gates
  hold for an instance as they do for Memex.
- One entry per customization, in the commit that makes or changes it. A
  later change to the same customization updates its entry and adds a
  `history` event.
- Each active entry has at least one black-box check. On an instance, writing
  that check is part of the customization: it is how a later update proves
  that the change still works.
- Prefer the places where a change conflicts least with Memex: a new feature
  folder, `client/src/features/core/ui/project.css` for theme rules, feature
  flags, a new migration, a new background module. Edit a Memex file only
  when the change needs it, and name the file in the entry.
- Never edit a migration that already ran. Add a new one.
- Ask the owner what they want when the outcome is unclear. Never invent an
  intent for an entry.

### The entry

`customizations/<YYYY-MM-DD>_<short_name>.json`. The file name without
`.json` is the `id`.

```json
{
  "id": "2026-12-03_reading_time_badge",
  "status": "active",
  "title": "Reading time on result cards",
  "intendedOutcome": "Each saved page in the dashboard shows its reading time, so I can pick short reads.",
  "effectiveChanges": {
    "summary": "A reading-time badge on result cards, computed from the stored word count.",
    "files": [
      "client/src/features/reading-time/",
      "client/src/features/search/ui/result-cards/save-type.ts"
    ],
    "migrations": [],
    "dependencies": [],
    "settings": []
  },
  "architecturalChoices": [
    "Reads the word count that the save pipeline stores; it adds no column."
  ],
  "invariants": ["Every result card of a saved page shows a reading time."],
  "checks": [
    {
      "name": "badge on result cards",
      "proves": "A saved page shows its reading time on the dashboard.",
      "command": ["pnpm", "run", "test:instance:reading-time"]
    }
  ],
  "basedOn": "<full SHA of the Memex commit in memex-version.json>",
  "history": [
    { "date": "2026-12-03", "event": "created", "note": "First version." }
  ]
}
```

- `intendedOutcome`: what the owner wanted, as a user of the instance sees
  it. Not the code.
- `effectiveChanges.files`: each path or glob that the change touches; a path
  that ends with `/` is a directory. Each file that differs from Memex must
  be named by an active entry, or `memex:sync` refuses to update.
- `architecturalChoices`: what the change relies on or decided, such as "keeps
  its own table", "replaced the reader toolbar". A Memex change that
  contradicts one is an intent conflict, which halts an update for the owner.
- `invariants`: what must stay true after each update.
- `checks`: black-box checks that prove `intendedOutcome`, run by
  `memex:sync verify black-box`.
- `basedOn`: the Memex commit that the change was last made against.
- `history`: `created`, `updated`, `retired`; a sync adds `woven`,
  `keep-yours`, `take-upstream`, `adapt` and `upstream-skipped`.
- `status`: `retired` when the customization is gone. Keep the file as a
  record.

### Black-box checks

A black-box check uses the instance as a user or a client does: its HTTP API,
its web app, or the extension. It does not import the code that it checks, so
a refactor by Memex does not break it, while a lost behaviour does.

- Check the outcome of `intendedOutcome`, not an implementation detail.
- Use real data, never synthetic data in expectations, as
  [UI end-to-end tests](../../../docs/agents/e2e-testing.md#real-data) requires.
- Never point a check at a production database.
- Give the check a `pnpm run` script, and put its command in the entry.

### Before you commit

```sh
pnpm run memex:sync check-log
```

It checks the staged result against Memex and lists uncovered files.
