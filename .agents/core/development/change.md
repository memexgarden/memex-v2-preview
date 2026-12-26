# Change a project

Follow the root AGENTS.md first. Describe outcomes and decisions in plain
language. Keep repository mechanics internal unless requested.

## Start a change

1. Check status and existing worktrees. Identify the owner's repository and
   intended destination branch. Verify both fetch and push URLs. Prefer the
   configured destination, otherwise the owner's default branch. For local
   work use the intended local branch. Fetch the destination when remote.
2. Follow [Check before new work](sync-source.md#check-before-new-work).
3. Run `pnpm run change start <short-name> <base-ref>` and work only in the
   printed directory. Reuse an existing dedicated worktree for this change.
   Confirm with `pnpm run change status`. Install with
   `pnpm install --frozen-lockfile --prefer-offline`.
4. For standing instructions use [instruction layers](../../core/AGENTS.md#instruction-layers).
   Default to the project. Save a rule in one scope, creating its guide if
   needed. Commit shared rules in their owning repository. Never commit
   personal preferences. Verify discovery after saving. On the
   template itself, put reusable rules in the shared guide for that area.
   Skip app startup and deployment. For other tasks without a running surface
   verify the relevant command or output.
5. For product work follow the setup guide and run `pnpm run dev` with
   isolated local data and ports. Keep it running and share the working
   preview URL as soon as the app responds. Never reuse production data.

## Develop and verify

For a new feature follow [Add a feature](add-feature.md). Follow ui-design, ui-performance-checklist
and ui-review for UI work. Apply the testing guide and write-black-box-test
for stable changed workflows. Run affected scenarios locally before handoff.
Load review, resolve valid findings and repeat affected checks.
[Fast mode](fast-mode.md) postpones the tests, checks and reviews that it lists. Use
make-commits for atomic commits. Share what to try and any limitations.
Wait for a request to publish. Approval of a design alone does not publish.

## Publish this change

One request covers the following steps unless the owner limits the scope.
Before step 1, run `pnpm exec bd search "Harden" --desc-contains "<branch>"`. If
it finds an issue that is not closed, [harden the feature](fast-mode.md#harden-the-feature) first.

1. Load testing, review, publishing and deployment. Confirm destination,
   approvals and deployment prerequisites. Check existing review, merge and
   rollout state before resuming.
2. Merge the base only for a conflict or when the change needs something
   new from it. Without pull request CI, integrate the latest base. Open or
   reuse a draft where supported. Include intent, checks and safe evidence.
   Repeat affected UI and black-box checks after a change.
3. Use the required project or bundled shipping command when it performs
   verification, locally or in draft CI, and reporting. Otherwise run
   `pnpm run publish:verify <base-ref>` on the clean integrated branch.
   This needs local Claude Code and Codex logins. Review any PR text
   separately. Resolve findings and reverify changes. Complete extra
   reporting and wait for required checks and approvals. Never bypass a
   refusal by switching paths.
4. Recheck the head. If it moved, verify again. With pull request CI, a moved
   base needs no update without a conflict. The
   [merge queue](../../../docs/agents/ci.md#merge-queue) or the push to `main`
   tests the combination. Otherwise integrate a moved base and verify again.
   Merge the reviewed head through the host with a merge commit, or add it to
   the merge queue. Only for a local repository without a forge or required CI, use `git merge --no-ff <verified-head>` in the clean
   destination worktree. Confirm both parents and the verified tree.
5. Hand the actual merged revision to the deployment guide. Report the live
   link and outcome or the last completed stage and any blocker.
6. Stop the servers and test environments that you started for this change.
   From another checkout run `pnpm run change clean --apply <worktree>`. It
   keeps the branch, and it refuses a worktree with work that could be lost.
   Report its reason. Never use `git worktree remove --force` or `rm -rf`.
