---
name: t3-handoff
description: Use when the user requests a "T3 handoff" or "t3-handoff". Finish the implementation plan with the user, then start a new T3 Code thread with their chosen model. The new thread contacts the original thread only for unexpected blockers.
---

# T3 handoff

## Before launch

- Reuse the current conversation and inspect the project to fill gaps. A complete plan states the outcome, scope and exclusions, implementation steps, affected callers, tests, acceptance criteria and delivery limits. Include the correct base and any unpublished work the new thread needs.
- Resolve every outstanding decision before launch. Research factual questions yourself. For choices that need the user, ask one focused question at a time with the tradeoffs and a recommendation. Carry forward settled answers. Once the plan is complete, proceed without a redundant approval round.
- Require a model named by the user for this handoff. If missing, ask which model to use. Verify the exact model and provider with `orchestrator_capabilities`. If unavailable or ambiguous, ask the user to choose. Never substitute a model.
- Get the originating thread's `currentThreadId` from `t3_thread_list`. Verify that the destination can contact it. If T3 or the return address is unavailable, stop and explain.

## Hand off and return

Use `t3_thread_launch` with the chosen `modelSelection`, a descriptive title and `notifyOnCompletion: false`. Follow T3 workspace rules. Check that the chosen base contains the required work. A fresh worktree excludes uncommitted edits.

Give the new thread a self-contained brief with the agreed plan, relevant evidence and file paths, project rules, validation and authorization limits. Include the actual originating thread ID and environment where needed. Give these directions:

> Own implementation and verification through completion. Report success in this new thread only. Resolve routine implementation problems within the plan. If an unexpected blocker requires a plan change, missing permission or a new decision, pause. Use t3_thread_send with mode auto to contact the originating thread. Include the evidence, the blocked step, options, your recommendation and how to reply to this thread. Wait for a decision. Do not change the plan independently or send progress updates.

Return the launch result's exact thread link to the user and end the turn. Do not wait, poll or monitor. If launch is uncertain, check the original request ID before retrying to avoid duplicate threads.

When a blocker arrives, read the implementation thread, resolve the issue here and send revised instructions back to that same thread. Ask the user only for decisions outside the agreed scope or authority. Return without waiting.
