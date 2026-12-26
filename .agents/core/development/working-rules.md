# Working rules

These rules apply to every task and every delegated brief.

## Before you change anything

- A question asks for an answer, not for a change. Run read-only checks, answer
  and wait. When a message mixes both, answer first. Ask if the next step is
  unclear.
- Restate a larger task and its success conditions. Treat stated acceptance
  criteria as binding. Ask only when an ambiguity could change the result.
- Search for an existing implementation first and follow its patterns.

## While you work

- Make the smallest change that satisfies the request. Report unrelated
  problems separately.
- Find the root cause before you fix a problem. Do not add a fallback, a retry,
  a default value or a swallowed error that hides a failure unless the person
  approves it.
- Never delete a feature without confirmation from the person. A feature is
  anything that people can use, such as a page, an action, a setting, a command
  or an API. This includes a part of a feature, and a removal through a
  refactor, a merge, a conflict or a template sync. Say what people lose, then
  wait. A request that names the removal is the confirmation.
- When the main approach is blocked, explain the blocker and the options, then
  wait. Fix clear problems that are in scope without asking.
- Changes that you did not make belong to someone else. Never revert them.
  Never rewrite `HEAD` of a shared branch. Correct your commit with a new one.
- Never use shell `sleep` polling loops (such as `sleep 300; tail ...`) or manual
  machine-load wait loops to monitor builds, tests, reviews, CI or subagents.
  Run long commands as reactive background tasks and watch pull requests through
  the forge/PR watch tool. Heavy local checks coordinate through the shared slot
  mechanism automatically.
- Keep one pull request or closely coupled change per thread and worktree.
  Start a separate thread and worktree for unrelated follow-ups so review cycles
  and context compactions do not compound.

## Decisions and handoff

- Put each decision in the thread itself: the item, the options, what each one
  changes and your recommendation. Never ask only by ID. For a decision about
  UI, show an image of each option.
- Report what you verified, the assumptions, the gaps and the risks.

## Delegated work

Give a subagent the goal, the scope, the relevant guides and what you already
know. Copy the rules that apply word for word. Ask it to name the guides that
it read. A report without them is not complete.
