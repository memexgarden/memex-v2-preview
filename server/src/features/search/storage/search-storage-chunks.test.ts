import { describe, expect, test } from "vitest";
import { SearchStorage } from "./search-storage";
import { testSearchDatabase } from "../utils/test-search-database";

const { createTestSearchDatabase, runSearchStorage } = testSearchDatabase(
  (db, directQueries) => new SearchStorage({ db, directQueries }),
);

const chunkRow = {
  id: "chunk-1",
  chunk_type: "text",
  ordinal: 0,
  text: "Feed the starter",
  metadata: null,
  embedding_status: "pending",
  model_version: null,
  embedding_updated_at: null,
};

describe("search chunks", () => {
  test("reads every page of the filtered chunks", async () => {
    const rows = Array.from({ length: 501 }, (_, ordinal) => ({
      ...chunkRow,
      id: `chunk-${ordinal}`,
      ordinal,
    }));
    const { requests, result } = await runSearchStorage(
      { content_search_chunks: rows },
      (storage) =>
        storage.getSearchChunks({
          contentEntityId: "page",
          searchChunkIds: ["chunk-1", "chunk-2"],
          onlyMissingEmbeddings: true,
          onlyPendingEmbeddings: true,
          ordinalStart: 0,
          ordinalEnd: 600,
        }),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "request": "GET content_search_chunks?select=id,chunk_type,ordinal,text:chunk_text,metadata,embedding_status,model_version,embedding_updated_at&content_entity_id=eq.page&id=in.(chunk-1,chunk-2)&embedding_status=eq.pending&or=(model_version.is.null,embedding_updated_at.is.null)&ordinal=gte.0&ordinal=lt.600&order=ordinal.asc,id.asc&offset=0&limit=500",
        },
        {
          "request": "GET content_search_chunks?select=id,chunk_type,ordinal,text:chunk_text,metadata,embedding_status,model_version,embedding_updated_at&content_entity_id=eq.page&id=in.(chunk-1,chunk-2)&embedding_status=eq.pending&or=(model_version.is.null,embedding_updated_at.is.null)&ordinal=gte.0&ordinal=lt.600&order=ordinal.asc,id.asc&offset=500&limit=500",
        },
      ]
    `);
    expect(result).toEqual(rows);
  });

  test("refuses a chunk without text", async () => {
    const { storage } = createTestSearchDatabase({
      content_search_chunks: [{ ...chunkRow, text: null }],
    });
    await expect(
      storage.getSearchChunks({ contentEntityId: "page" }),
    ).rejects.toThrow();
    await expect(storage.getSearchChunkTexts(["chunk-1"])).rejects.toThrow();
  });

  test("reads chunk references, anchors, texts and IDs", async () => {
    const { requests } = await runSearchStorage(
      { content_search_chunks: [chunkRow] },
      async (storage) => [
        await storage.getSearchChunkReferenceRows({
          contentEntityId: "page",
          strategyKey: "sections",
          strategyVersion: 2,
        }),
        await storage.getPrimarySearchChunkAnchors(["chunk-1"]),
        await storage.getSearchChunkTexts(["chunk-1"]),
        await storage.getSearchChunkMetadataByIds(["chunk-1"]),
        await storage.getSearchChunkIdsForEntityIds(["page"]),
        await storage.getSearchChunkIdsForSelector("selector"),
        await storage.getSearchChunkIdsMissingEmbeddings(["chunk-1"]),
        await storage.getRecentSearchChunkEmbeddingRows(["page"]),
      ],
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "request": "GET content_search_chunks?select=id,text:chunk_text,ordinal,metadata,anchors:content_search_chunk_anchors(selector:content_entities!content_search_chunk_anchors_selector_content_entity_id_fkey(id,external_id,metadata))&content_entity_id=eq.page&strategy_key=eq.sections&strategy_version=eq.2&metadata->>manual_selector_content_id=is.null&anchors.role=eq.primary&order=ordinal.asc&offset=0&limit=500",
        },
        {
          "request": "GET content_search_chunk_anchors?select=search_chunk_id,selector_content_entity_id&search_chunk_id=in.(chunk-1)&role=eq.primary",
        },
        {
          "request": "GET content_search_chunks?select=id,text:chunk_text&id=in.(chunk-1)",
        },
        {
          "request": "GET content_search_chunks?select=id,metadata&id=in.(chunk-1)",
        },
        {
          "request": "GET content_search_chunks?select=id&content_entity_id=in.(page)",
        },
        {
          "request": "GET content_search_chunk_anchors?select=search_chunk_id&selector_content_entity_id=eq.selector",
        },
        {
          "request": "GET content_search_chunks?select=id&id=in.(chunk-1)&model_version=is.null",
        },
        {
          "request": "GET content_search_chunks?select=content_entity_id,embedding_updated_at&content_entity_id=in.(page)&model_version=not.is.null",
        },
      ]
    `);
  });

  test("writes the state of chunk embeddings", async () => {
    const { requests, result } = await runSearchStorage(
      {
        store_search_chunk_embedding: { rpc: true },
        write_missing_search_chunk_embedding: { rpc: false },
      },
      async (storage) => {
        await storage.clearSearchChunkEmbeddingsForEntityIds(["page"]);
        await storage.clearSearchChunkEmbeddingsForChunkIds(["chunk-1"]);
        await storage.failSearchChunkEmbeddings({
          chunkIds: ["chunk-1", "chunk-1", ""],
          errorMessage: "timeout",
        });
        await storage.skipSearchChunkEmbeddings({
          chunkIds: ["chunk-1", ""],
          reason: "no credits",
        });
        await storage.deferPendingSearchChunkEmbeddings({
          contentEntityId: "page",
          searchChunkIds: ["chunk-1"],
          nextRetryAt: "2026-01-01",
        });
        return [
          await storage.updateSearchChunkEmbedding({
            searchChunkId: "chunk-1",
            modelVersion: "model",
            sourceText: "text",
          }),
          await storage.writeMissingSearchChunkEmbedding({
            searchChunkId: "chunk-1",
            contentEntityId: "page",
            embedding: "[1]",
            modelVersion: "model",
            updatedAt: "2026-01-01",
          }),
        ];
      },
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "body": {
            "embedding_updated_at": null,
            "model_version": null,
          },
          "request": "PATCH content_search_chunks?content_entity_id=in.(page)",
        },
        {
          "body": {
            "embedding_updated_at": null,
            "model_version": null,
          },
          "request": "PATCH content_search_chunks?id=in.(chunk-1)",
        },
        {
          "body": {
            "p_chunk_ids": [
              "chunk-1",
            ],
            "p_error": "timeout",
          },
          "request": "POST fail_search_chunk_embeddings",
        },
        {
          "body": {
            "p_chunk_ids": [
              "chunk-1",
            ],
            "p_reason": "no credits",
          },
          "request": "POST skip_search_chunk_embeddings",
        },
        {
          "body": {
            "embedding_next_retry_at": "2026-01-01",
          },
          "request": "PATCH content_search_chunks?content_entity_id=eq.page&id=in.(chunk-1)&embedding_status=eq.pending",
        },
        {
          "body": {
            "p_chunk_id": "chunk-1",
            "p_model_version": "model",
            "p_source_text": "text",
          },
          "request": "POST store_search_chunk_embedding",
        },
        {
          "body": {
            "p_content_entity_id": "page",
            "p_embedding": "[1]",
            "p_model_version": "model",
            "p_search_chunk_id": "chunk-1",
            "p_updated_at": "2026-01-01",
          },
          "request": "POST write_missing_search_chunk_embedding",
        },
      ]
    `);
    expect(result).toEqual([true, false]);
  });

  test("sends nothing for an empty chunk list", async () => {
    const { requests } = await runSearchStorage({}, async (storage) => {
      await storage.failSearchChunkEmbeddings({
        chunkIds: [""],
        errorMessage: "timeout",
      });
      await storage.skipSearchChunkEmbeddings({ chunkIds: [], reason: "" });
      await storage.deferPendingSearchChunkEmbeddings({
        contentEntityId: "page",
        searchChunkIds: [],
        nextRetryAt: "2026-01-01",
      });
      await storage.getSearchChunkTexts([]);
      await storage.getSearchChunkIdsForEntityIds([]);
      await storage.getSearchChunkIdsMissingEmbeddings([]);
    });
    expect(requests).toEqual([]);
  });

  test("writes and removes the chunks of a content entity", async () => {
    const { requests, result } = await runSearchStorage(
      { has_prior_content_index_rows: { rpc: true } },
      async (storage) => {
        await storage.deleteSearchChunks(["chunk-1"]);
        await storage.upsertManualSelectorSearchChunk({
          searchChunk: { id: "chunk-1" } as never,
          anchor: { search_chunk_id: "chunk-1" } as never,
        });
        await storage.persistContentIndexChunkBatch({
          parentContentEntityId: "page",
          selectorRows: [],
          relationshipRows: [],
          searchChunkRows: [],
          anchorRows: [],
          embeddingJobs: [],
        });
        await storage.cleanupStaleContentIndexRows({
          parentContentEntityId: "page",
          keepSearchChunkIds: ["chunk-1"],
          keepSelectorContentIds: [],
          pruneStaleSelectorRows: true,
        });
        return storage.hasPriorContentIndexRows({
          parentContentEntityId: "page",
          pruneStaleSelectorRows: false,
        });
      },
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "request": "DELETE content_search_chunks?id=in.(chunk-1)",
        },
        {
          "body": {
            "id": "chunk-1",
          },
          "request": "POST content_search_chunks?on_conflict=id",
        },
        {
          "body": {
            "search_chunk_id": "chunk-1",
          },
          "request": "POST content_search_chunk_anchors?on_conflict=search_chunk_id,selector_content_entity_id",
        },
        {
          "body": {
            "p_anchor_rows": [],
            "p_embedding_jobs": [],
            "p_parent_content_entity_id": "page",
            "p_relationship_rows": [],
            "p_search_chunk_rows": [],
            "p_selector_rows": [],
            "p_store_context_only": true,
            "p_user_id": null,
          },
          "request": "POST persist_content_index_chunk_batch",
        },
        {
          "body": {
            "p_keep_search_chunk_ids": [
              "chunk-1",
            ],
            "p_keep_selector_content_ids": [],
            "p_parent_content_entity_id": "page",
            "p_prune_stale_selector_rows": true,
          },
          "request": "POST cleanup_stale_content_index_rows",
        },
        {
          "body": {
            "p_parent_content_entity_id": "page",
            "p_prune_stale_selector_rows": false,
          },
          "request": "POST has_prior_content_index_rows",
        },
      ]
    `);
    expect(result).toBe(true);
  });
});
