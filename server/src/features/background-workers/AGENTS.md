# Background Worker Agent Instructions

Read [Code architecture](../../../../docs/agents/code-architecture.md) before changing the worker runtime, registry, or any runner in this directory.

## Runner boundary

Worker runners are execution adapters. Keep them limited to:

- payload validation and normalization
- dependency composition
- process lifecycle, polling, scheduling, and concurrency control
- invoking a backend feature-logic entrypoint
- process-level logging and outcome reporting

Put feature workflows in `server/src/features/<feature>/logic/`. Put database,
database RPC, and object-storage operations in feature storage. Put external API
and SDK calls in feature services.

Creating clients while composing runtime dependencies is allowed. Using those
clients directly for feature work in a runner is not.

## Existing code

Some runners contain legacy raw persistence, HTTP, and workflow logic. Those files
are technical debt, not patterns for new work. Do not spread those violations when
adding or changing behavior.

Prefer the delegation shape used by
[`runners/auto-tagging-backfill.ts`](runners/auto-tagging-backfill.ts).
