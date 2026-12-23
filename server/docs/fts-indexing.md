# Content Indexing (Search Chunks + Qdrant)

The **indexContent** flow builds canonical `content_search_chunks` and any applicable `content_search_chunk_anchors` in Postgres for types with an indexing handler. The worker returns an unknown-type result for types without a handler, such as `pinterest`. Qdrant indexes lexical text and stores dense vectors when embedding is enabled and the handler generates them.

Postgres `pgvector` (`content_search_chunks.embedding`), `pg_trgm`, `update_search_vector`, and the legacy `content_embeddings` table have been removed; active lexical and semantic retrieval run against Qdrant (`QdrantSearchStorage` / `qdrant_hybrid_search_v1_internal` for relational scoping and hydration).

## Architecture

- **Function route:** `index-content` in `server/src/features/search/function-routes.json`
- **Orchestration & finalization:** `server/src/features/search/handlers/index-content.ts`
- **Type dispatch & worker:** `server/src/features/search/utils/index-content-worker.ts` (`loadHandler`)
- **Per-type handlers:** `server/src/features/search/indexing/handlers/<type>.ts`
- **Shared chunk/embedding helpers:** `server/src/features/search/indexing/shared/` (`handler-utils.ts`, `selector-chunks.ts`, `embeddings.ts`, `target.ts`)
- **Qdrant indexing & sync:** `server/src/features/search/logic/qdrant-chunk-indexing-logic-plugin.ts`, `server/src/features/search/storage/qdrant-search-storage.ts`, and background worker runner `server/src/features/background-workers/workers/runners/qdrant-search-sync.ts`

### How content gets indexed

1. `save-content-entity` saves the content. When enrichment applies, `enrich-content` sets `content_entities.lifecycle_status` to `enrichment-done` when it finishes.
2. `index-content` loads the `content_entities` row (`id`, `type`, `metadata`, `user_id`) and resolves the effective `user_id`.
3. `index-content-worker.ts` dispatches to the content type's handler in `server/src/features/search/indexing/handlers/<type>.ts`.
4. The handler persists canonical `content_search_chunks` (and selector anchors via `content_search_chunk_anchors` for chunked/anchored types) and marks pending embeddings.
5. During indexing, `syncAndEmbedContentEntityEffect` syncs lexical points to Qdrant before embedding eligible pending chunks. PDF embeddings use a separate `process-pdf-embeddings` job path. Qdrant points use `content_search_chunks.id` as their key. Embedding writes update `embedding_status`, `model_version`, and `embedding_updated_at` in Postgres.

For annotations, the handler compiles the annotation's TipTap content together with referenced selector text and referenced content titles (without duplicating referenced full web text or full video transcripts).

---

## Persistence Contract

### Postgres (source of truth & relational scope)

- `content_entities`: canonical entity row (`id`, `type`, `metadata`, `target_id`).
- `user_content_entities` and `user_content_entity_references`: user library membership and annotation/reference links.
- `content_search_chunks`: canonical persisted retrieval chunks (`id`, `content_entity_id`, `chunk_type`, `ordinal`, `text`, `context_text`, `metadata`, `strategy_key`, `strategy_version`, `embedding_status`, `model_version`, `embedding_updated_at`). On context-only rows, `text` is null and `context_text` holds the part before the anchored passage. Read the full text through `chunk_text`. Qdrant stores the vectors.
- `content_search_chunk_anchors`: links chunks to selector rows for click/scroll/highlight citation anchoring.

### Qdrant (lexical + vector retrieval)

- Chunk points store dense embeddings and lexical payloads keyed by `content_search_chunks.id`.
- Named-entity alias matching and chat-history search also run through Qdrant collections rather than Postgres `to_tsvector` or `pg_trgm`.
- `qdrant-search-sync` in `server/src/features/background-workers/workers/runners/qdrant-search-sync.ts` keeps Qdrant synchronized with database changes.

---

## Adding a New Content Type

Follow [`docs/for-agents-internal/adding-content-types-checklist.mdx`](../../docs/for-agents-internal/adding-content-types-checklist.mdx) and [`docs/for-agents-internal/embedding-provenance.mdx`](../../docs/for-agents-internal/embedding-provenance.mdx):

1. Add the entity type in `common/src/features/page-interactions/types.ts` (and URL detection / ID policy if applicable).
2. Wire save and enrichment (`save-content-entity`, `enrich-content`).
3. Create a handler in `server/src/features/search/indexing/handlers/<type>.ts` that emits canonical `content_search_chunks` (and `content_search_chunk_anchors` if chunked/anchored).
4. Register the type in `loadHandler` in `server/src/features/search/utils/index-content-worker.ts`.

---

## Troubleshooting

1. Verify `content_search_chunks` rows exist for the `content_entity_id` and check `embedding_status`, `model_version`, and `embedding_updated_at`.
2. Check background worker logs (local: `node server/launcher/cli.mjs logs workers --follow`) for embedding or `qdrant-search-sync` failures.
3. Verify Qdrant is reachable (`node server/launcher/cli.mjs status` locally; default HTTP port `6333`).
4. Inspect live Qdrant retrieval locally with `pnpm run search:qdrant`.
