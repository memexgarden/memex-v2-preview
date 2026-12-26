# Memex development rules

These rules add to the [working rules](../../core/development/working-rules.md)
and the [shared development guide](../../core/development/AGENTS.md).

## Replies

Be brief. Answer directly. Give more detail only when the person asks or the
task needs it.

## Approval policy

- Reuse existing parts first. If none fits, add a small project composite or a
  backwards-compatible option on a part that the project owns. Keep existing
  callers, accessibility, tokens and interaction patterns. Never edit
  generated or template-owned parts by hand.
- Ask before a breaking change, a change to a shared default, a new design
  pattern or a new cost.
- Explain routine choices at handoff.

## Documents

Do not add a documentation file or an HTML explainer unless the person asks.
Explain in the reply. Keep internal notes and one-off scripts out of Git.

## Changes to Memex

Follow the [Memex change workflow](../../core/development/memex-change.md) for
changes, previews, saved rules and publication. A touched source file over
20,000 bytes must get smaller (`pnpm run check:touched-file-size`). Only a
person accepts growth. A growing manifest, not source code, may be marked
`linguist-generated` in `.gitattributes` with a one-line comment. Name it in the
handoff.
