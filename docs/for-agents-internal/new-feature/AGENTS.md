# Planning and adding a feature

For a new feature, a new content type, and for an implementation plan.

## Gate

1. Restate the request and its acceptance criteria before you change files.
   Stated criteria are binding; otherwise infer the minimum set and state it.
   Criteria describe product behaviour and the checks that prove it, with the
   tests that its risk calls for ([testing](../../agents/testing.md#choose-the-test-by-risk)).
2. When ambiguity could change the result, ask before you build.
3. Search for an existing implementation (components, Logic classes,
   services, storage, API clients, utilities) and reuse it. Never build a
   second one.
4. Put each piece in its layer and feature folder, as
   [Architecture](../../agents/code-architecture.md) says. No direct cross-feature
   imports: use public types or typed events.
5. Each part that you touch also obeys its own gate in the root `AGENTS.md`:
   UI, frontend logic, backend.
6. A new content type follows the
   [content type checklist](../adding-content-types-checklist.mdx) from its
   first step.
7. Any action that a person can do in Memex may also be offered to MCP
   clients, if we want to add it. This permits an action and does not require
   one. Set `external` in the
   [action list](../../../common/src/features/core/utils/agent-actions/agent-action-tree-entries.ts)
   and keep the scopes, approval, feature flag and account checks of the action.

## Read when it applies

- Where code belongs, class roles and dependency flow:
  [Architecture](../../agents/code-architecture.md).
- Conventions for names, imports, comments, Services and edge functions:
  [Writing code](../writing-code.mdx).
- Embeddings: [embedding provenance](../embedding-provenance.mdx).
- A content viewer: [content viewer backends](../content-viewer-backends.mdx).
- Save, enrichment or indexing behaviour:
  [`server/src/features/AGENTS.md`](../../../server/src/features/AGENTS.md).
- A feature behind a flag:
  [`common/src/features/feature-flags/AGENTS.md`](../../../common/src/features/feature-flags/AGENTS.md).
- A new Service: design its interface so a test implementation can stand in
  for it; add that implementation when a test of this change needs it.
