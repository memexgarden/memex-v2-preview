# Refactors

## Gate

1. Refactor only when the person asks. In other work, report code that breaks
   the rules; do not clean it up.
2. Keep behaviour the same unless the person asks for a change in behaviour.
3. Change and validate in small steps. Do not let a refactor grow past its
   stated scope.
4. Do not copy legacy patterns into new code. Move code toward the layers in
   [Architecture](../../agents/code-architecture.md).
5. Use proper interfaces, adapters or narrower types instead of
   `as unknown as SomeType`. When a double cast cannot be avoided, name it and
   its reason in the handoff.
6. Keep the existing tests passing unchanged; a refactor that keeps behaviour needs no test change.

## Read when it applies

- Layers, dependency flow and the check before you hand off a structural
  change: [Architecture](../../agents/code-architecture.md).
- Naming, imports and comments: [Writing code](../writing-code.mdx).
- A UI or UI Logic refactor: the gates of the
  [UI](../ui-components/AGENTS.md#gate) and
  [frontend logic](../frontend-logic/AGENTS.md#gate) guides.
