# Bug hunting and root-cause fixes

## Gate

1. Find the root cause before you change code. A change that only hides the
   symptom is a fallback.
2. No fallback, retry, swallowed error or default value that hides the failure,
   unless the person approves it. When the real fix is blocked, stop, explain
   the blocker and the tradeoff, and wait.
3. A caught failure that stays operationally important is captured
   explicitly: frontend through the error-handling event or service, backend
   through `captureBackendSentryException`. Sentry capture does not replace
   showing the error to the user.
4. Fix only the reported bug, with the smallest change. Report other bugs that
   you find; do not fix them in the same change.
5. In the handoff, state the root cause, the fix, and what you could not
   verify.

## Read when it applies

- Error capture rules and the reasons for them:
  [Writing code, Error capture](../writing-code.mdx#error-capture).
- The bug is in a layer boundary (Logic, Service, Storage, background module):
  [Architecture](../../agents/code-architecture.md).
- The bug is in UI or UI Logic: the gates of the
  [UI](../ui-components/AGENTS.md#gate) and
  [frontend logic](../frontend-logic/AGENTS.md#gate) guides apply to the fix.
- Production data or the database is involved: [Database](../../agents/database.md)
  before any command.
