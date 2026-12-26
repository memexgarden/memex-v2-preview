# Background Worker Agent Instructions

Read [Code architecture](../../../../docs/agents/code-architecture.md) before changing the worker runtime, registry, or any runner in this directory.

## Runner boundary

Worker runners are execution adapters. Keep them limited to:

- payload validation and normalization
- dependency composition
- process lifecycle, scheduling, startup recovery and concurrency control
- invoking a backend feature-logic entrypoint
- process-level logging and outcome reporting

Put feature workflows in `server/src/features/<feature>/logic/`. Put database,
database RPC, and object-storage operations in feature storage. Put external API
and SDK calls in feature services.

Creating clients while composing runtime dependencies is allowed. Using those
clients directly for feature work in a runner is not.

## Direct work

A runner gets each item by a direct call and runs it with `createDirectWork`
(`core/utils/direct-work.ts`), which joins calls for the same item and limits
how many run at once. It holds the item with `workOwnership.hold`; startup
recovery uses `runIfFree`. Do not add claims, leases, `LISTEN` or polling. Only
work that no call causes gets a schedule: X sync and the content body cleanup.

With idle sleep, a direct call wakes the workers. Work that no call wakes them
for needs a check in `self-hosting/runtime/core-idle-waker.ts`.

## Stop

A stop signals all runners at the same time, waits for the runs and requests
that it accepted, and only then closes the database pool and the process lock.
The whole stop has 9 seconds, because the launcher kills the process after 10.
`stop()` of a runner interrupts its work or lets a short step finish. It leaves
the item unfinished for the next start, never completed or failed. A runner owns
its schedule and starts none after a stop.

## Existing code

Some runners contain legacy raw persistence, HTTP, and workflow logic. Those files
are technical debt, not patterns for new work. Do not spread those violations when
adding or changing behavior.

Prefer the delegation shape used by
[`runners/auto-tagging-backfill.ts`](runners/auto-tagging-backfill.ts).
