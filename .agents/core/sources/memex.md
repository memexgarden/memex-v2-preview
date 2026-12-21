# Memex updates

An instance is a copy of Memex that has `memex-version.json`. Its owner may
have changed it with agents. `customizations/` holds one entry per change of
the owner: the intended outcome, the effective changes, the architectural
choices it relies on, its invariants, and the black-box checks that prove it.
The [Memex change workflow](../development/memex-change.md) guide describes the format.

`pnpm run memex:sync` replays each new Memex commit, oldest first. It stops at
each commit that does not apply cleanly or that fails a per-commit check. It
never moves past a stop on its own, because a conflict left behind puts each
later commit on a wrong base. You resolve each stop, and the sync continues.

## Rules

- Only import core instructions exactly as supplied by upstream. Never
  weave local rules into them or log them as customizations. For existing
  local drift, preserve the owner's intent in a project extension and
  restore the upstream version before finishing. Run `pnpm run check:instructions`
  after finishing.
- Keep project instructions in their owning repository and personal
  preferences local. Neither needs an application customization entry.
  If upstream touches a reserved instruction path, stop and report the
  conflict. Never move those instructions into core to resume the update.
- Never skip a Memex commit. Only the owner can skip one, with
  `memex:sync skip`, in a terminal. You never suggest a skip as the easy way
  out. You offer it only next to the other answers of a halt.
- Never edit a migration that the instance already ran. The migration runner
  checks each file's checksum. Write a new migration instead.
- Never guess an intent. When a changed file has no customization entry, stop
  and ask the owner what the change is for, then log it.
- Keep each customization entry true: a weave that changes what a
  customization does or relies on also updates its entry.

## Workflow

1. Follow [Start or resume](../development/memex-change.md#start-or-resume)
   for instance setup and dependencies. Keep any stopped replay and its
   conflicts intact.
2. For a new replay run `pnpm run memex:sync plan --target <approved-full-SHA>`.
   Keep the pinned target when resuming. If planning reports unrecorded
   local changes, follow the Memex change guide to log them, commit the
   entries and repeat planning.
3. Run `pnpm run memex:sync apply`. At each stop it prints a brief: the
   files, why Memex made the change (the commit message and the Memex
   changelog entries), and the owner's customizations on those files.
4. Classify the stop, as the next section says, and resolve it:
    - **Mechanical**: weave, `git add` each file, then
      `pnpm run memex:sync apply --woven "<what you wove>" --customization <id> ...`.
    - **Intent conflict**: halt for the owner, as "Halt" says.
5. When `apply` has replayed each commit:
    ```sh
    pnpm run memex:sync verify install
    pnpm run memex:sync verify check
    pnpm run memex:sync verify black-box
    pnpm run memex:sync finish
    ```
    A failing check: fix it as a weave of the commit that broke it (step 6),
    commit, and run the check again.
6. A black-box check that fails after the replay: `verify black-box` prints
   the `git bisect` commands that find the replayed commit that broke it.
   Classify that commit's change as in step 4. Weave the fix in a new commit
   that names the Memex commit and the customization, and update the entry.
7. `finish` stops when a file differs from Memex and no entry names it: - A weave needed the file: add it to the customization's
   `effectiveChanges.files`, and commit. - The file must equal Memex, for example a change that Memex made in a
   merge commit, which a replay does not see:
   `pnpm run memex:sync align <path> ...`.
   Include each weave and owner decision in the update summary.

## Classify a stop

Read the Memex change's intent and each customization entry in the brief.
Then read the code of both sides: `git show <commit>` for Memex, the entry's
files for the owner.

It is **mechanical** when both intents can hold at once:

- both sides edited the same lines for different purposes;
- Memex renamed, moved or split code that the owner changed;
- Memex changed an API that the owner's code calls, and the owner's code can
  call the new one with the same outcome;
- a per-commit check fails because the owner's code needs the same
  adjustment that Memex made to its own code.

Weave it: keep the owner's outcome, then apply what the Memex commit
intended. When a file changed too much for the patch, read the Memex diff and
make the same change by hand. Run the customization's checks when they apply
at this point. Then continue with `apply --woven`.

It is an **intent conflict** when no weave keeps both:

- Memex removes or redesigns something that an architectural choice of a
  customization relies on;
- the change would break an invariant of a customization, and no weave
  preserves it;
- Memex now does the same thing in another way, so the owner's change
  duplicates or contradicts it;
- Memex moved the layer that the owner extended, and the owner's change
  would need a new design.

## Halt

```sh
pnpm run memex:sync halt --customization <id> ... --question "<question>"
```

Write the question for an owner who does not read code: what Memex changed
and why, what the owner's change does, and why both cannot hold. The command
prints the owner's answers:

- `decide keep-yours`: keep the owner's change. You rewrite the Memex change
  around it.
- `decide take-upstream`: take the Memex change. You retire the customization
  (`"status": "retired"`) or rewrite it to fit.
- `decide adapt`: keep the owner's outcome, rebuilt on the new Memex design.
- `skip`: leave the Memex commit out. Later updates can then break.

Only the owner runs `decide` and `skip`, in a terminal. After `decide`, carry
out the answer, update the entry, `git add` each file, and continue with
`apply --woven`. The commit records the decision.

## The version file

`memex-version.json` records the upstream URL and branch, the last Memex
commit that the instance has, the owner's `skipped` commits and `decisions`,
and the `checks`: `perCommit` runs after each replayed commit, `batch` in
`verify check`, `blackBox` in `verify black-box` with each active
customization's own checks. Only the owner changes `checks`.
