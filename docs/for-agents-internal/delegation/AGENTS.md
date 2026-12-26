# Delegating work to a subagent

## Gate

1. Write the brief from the template below. The subagent knows only the brief.
2. Paste the gate of each work type that the task touches from
   [its guide](../../../.agents/memex/AGENTS.md#guides-by-type-of-work), word for word. Never paraphrase or shorten a gate.
3. Never weaken a rule. Do not add "or similar", "or exactly their classes",
   "where possible", "if practical" or any other way out.
4. Tell the subagent to open the root `AGENTS.md` and the leaf document of its
   work type before its first edit.
5. A report that does not start with a `Read:` line naming the root
   `AGENTS.md`, the leaf document and the in-repo usage it modelled on is not
   done. Send a new brief; do not accept the work.

## Brief template

```text
First open <change worktree>/AGENTS.md, load its instruction layers, then open <leaf document>.
Read both before your first edit. Work in that same linked worktree throughout.
Other agents edit this tree, so never revert, stage or commit their changes.
Wait for completion notifications. Never poll with shell `sleep`.
Never set `MEMEX_FULL_CHECK_CONFIRMED=1` for routine edits.

Request (the person's words, verbatim):
<request>

Acceptance criteria:
<criteria>

Scope: <files or folders>. Out of scope: <what not to touch>.
Known facts and ruled-out approaches: <facts, with paths>

Gate (verbatim from the guide of the work type; binding as written):
<paste the gate of each work type>

If a gate rule blocks the task, stop and report the conflict. Do not work
around it.

Validation: <what validation/AGENTS.md requires, or "none: cosmetic-only">

Report:
- First line: "Read: <every file you opened>; Modelled on: <path:line>".
- Then what changed, what you verified, what you did not verify, and open
  questions.
```

## Parallel work, follow-ups and reporting

- Split agreed multi-part implementation work across parallel subagents with disjoint file ownership. Name the single owner of each shared file; other subagents report needed edits instead of editing it. The lead integrates and runs the combined typecheck and visual checks after all parts land.
- When the user sends a follow-up message, judge by content (same surface, component, or goal) whether it belongs to an active subagent or a new task. Queue normal follow-ups; steer only when the new instruction conflicts with the earlier one.
- After each subagent turn, give the user a brief summary: what changed, what was verified or not, and any blockers or decisions needed.

## Read when it applies

- Test runs through subagents: [testing](../../agents/testing.md#subagent-test-execution).
- An independent UI review: use the [Memex inputs](../../agents/ui-patterns.md#before-handoff)
  for `ui-review`. Include the request, base, routes, states and evidence paths
  without an author summary.
