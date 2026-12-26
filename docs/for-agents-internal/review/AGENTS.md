# Code review, pull requests and agent review

## One PR per thread

Use one thread for a single pull request or a stack of dependent pull requests.
Start a new thread and worktree for each unrelated follow-up to keep reviews separate.

## Gate

Before `pnpm run review:local` or `pnpm run pr:ship`, run
`pnpm run validate:pre-review`. If that script is absent, run
`pnpm run validate:touched <changed-file> [...]`. Fix issues from
`check:effect`, `check:touched-file-size`, `check:instructions` and
`check:knip`. Check the diff for `comment-restates-code` (see step 8).
Commit all these fixes together before Claude Code and Codex review the change.

1. Review the diff against the gate of each
   [guide](../../../.agents/memex/AGENTS.md#guides-by-type-of-work) that the diff touches, plus [Writing code](../writing-code.mdx) and the
   [Code architecture](../../agents/code-architecture.md).
   Report findings; do not change code unless the person asks.
2. For UI follow [Memex visual review](../../agents/ui-patterns.md#before-handoff).
   A fresh `ui-review` subagent reviews new UI and substantial changes before
   handoff. Include evidence and the reference in the PR description.
3. Follow [publication](../../../.agents/core/development/memex-change.md#publish-this-change).
   Open a draft only on request or as part of publication. Include the
   intended outcome and evidence. Review the description separately when
   the local review only saw commits.
4. Use `pnpm run publish:verify <base-ref>` on a clean, integrated change
   branch unless a required project command covers the same gates. The local
   review uses the installed Claude Code and Codex CLIs with local logins.
   Missing tooling or incomplete reviews block publication. Local evidence
   covers the recorded commands and models for that base, head and tree.
   Keep separate UI and workflow evidence with the review.
5. Follow applicable repository guards for draft, ready and push operations.
   Stop on refusal, report why and fix in-scope causes. Never manually
   manufacture a sign-off or override a hook.
6. When the review has findings, show the person each one in the thread (but
   see 8): its
   ID, file:line, rule, what it says and your verdict (correct, wrong, or needs
   their decision). Change the text only where a finding is correct. Do not run
   the review again to get a different result.
7. Only an authorized person accepts a finding, and only when its
   rule permits approval. Ask with the finding itself, never only its ID
   ("approve F19?"): quote it, say what accepting it leaves in the code and
   what fixing it would take, and give your recommendation. For a UI finding,
   embed a screenshot of the exact section it concerns. After the person
   approves it, use the configured approval mechanism. Never approve one for them.
8. Never ask the person about a `comment-restates-code` finding. Delete the
   comment, or rewrite it to give the reason the code cannot say, and name the
   finding in one line of the handoff.

## Read when it applies

- A comment in the code with an `RX-` code, or a rule that a change seems to
  break on purpose: [Review exceptions](../../agents/project/review-exceptions.md)
  and, for exceptions everywhere, [reversals](../../agents/project/reversals.md).
- How the agent review works, its sign-off and its secrets:
  [Agent review](../../agents/agent-review.md). The template owns that document.
  The optional GitHub reviewer reads an open pull request for its description.
- The jobs of CI and the same checks on this computer:
  [CI](../../agents/ci.md).
- The review rules of Memex: [`.agents/review/project-rules.md`](../../../.agents/review/project-rules.md).
- Commits: the [commit guide](../../../.agents/core/publishing/make-commits.md), when the person asks for commits.
