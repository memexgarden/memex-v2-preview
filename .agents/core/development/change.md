# Change a project

Follow the root AGENTS.md first. Describe outcomes and decisions in plain
language. Keep repository mechanics internal unless requested.

## Start a change

1. Check status and existing worktrees. Identify the owner's repository and
   intended destination branch. Verify both fetch and push URLs. Prefer the
   configured destination, otherwise the owner's default branch. For local
   work use the intended local branch. Fetch the destination when remote.
2. Before each new change, including standing rules, compare the destination's
   template-version.json commit with the live template main tip using
   `git ls-remote --exit-code <verified-template-url> refs/heads/main`.
   Fetch and check ancestry for differing tips. Recommend finishing pending
   updates first and let the owner update or defer. Report unknown or
   divergent history explicitly. Never mark deferred commits skipped.
   Use sync-template in a separate worktree for approved updates, then
   reload guides and start from the updated base. Skip this check for
   template maintenance itself, sync itself and continuing the same change.
3. Run `pnpm run change start <short-name> <base-ref>` and work only in the
   printed directory. Reuse an existing dedicated worktree for this change.
   Confirm with `pnpm run change status`. Install with `pnpm install`.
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
Load review, resolve valid findings and repeat affected checks. Use
make-commits for atomic commits. Share what to try and any limitations.
Wait for a request to publish. Approval of a design alone does not publish.

## Publish this change

One request covers the following steps unless the owner limits the scope.

1. Load testing, review, publishing and deployment. Confirm destination,
   approvals and deployment prerequisites. Check existing review, merge and
   rollout state before resuming.
2. Integrate the latest base. Open or reuse a draft where supported. Include
   intent, checks and safe evidence. Repeat affected UI and black-box checks.
3. Use the required project or bundled shipping command when it performs
   local verification and reporting. Otherwise run
   `pnpm run publish:verify <base-ref>` on the clean integrated branch.
   This needs local Claude Code and Codex logins. Review any PR text
   separately. Resolve findings and reverify changes. Complete extra
   reporting and wait for required checks and approvals. Never bypass a
   refusal by switching paths.
4. Recheck base and head. If either moved, integrate and verify again.
   Merge the reviewed head through the host with a merge commit. Only for a local repository without a forge or required CI, use `git merge --no-ff <verified-head>` in the clean
   destination worktree. Confirm both parents and the verified tree.
5. Hand the actual merged revision to the deployment guide. Report the live
   link and outcome or the last completed stage and any blocker.
