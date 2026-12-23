import { describe, expect, test } from "vitest";
import { SearchStorage } from "./search-storage";
import type { SearchStorageInterface } from "./types";
import { testSearchDatabase } from "../utils/test-search-database";

const { createTestSearchDatabase, runSearchStorage } = testSearchDatabase(
  (db, directQueries) => new SearchStorage({ db, directQueries }),
);

describe("content indexing work", () => {
  test("merges running and enriched requests in creation order", async () => {
    const request = (id: string, created_at: string) => ({
      id,
      content_entity_id: `page-${id}`,
      content_type: "web",
      user_id: "user-1",
      created_at,
    });
    const { requests, result } = await runSearchStorage(
      {
        content_processing_requests: [
          request("b", "2026-01-02"),
          request("c", "2026-01-01"),
          request("a", "2026-01-02"),
        ],
      },
      (storage) =>
        storage.listUnfinishedContentIndexingRequests({
          updatedSince: "2026-01-01",
          excludedSource: "import",
          excludedSourcePattern: "import:%",
        }),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "request": "GET content_processing_requests?select=id,content_entity_id,content_type,user_id,created_at&overall_status=eq.running&updated_at=gte.2026-01-01&source=neq.import&source=not.like.import:%&content_entity_id=not.is.null&indexing_status=eq.running&order=created_at.asc,id.asc&offset=0&limit=500",
        },
        {
          "request": "GET content_processing_requests?select=id,content_entity_id,content_type,user_id,created_at&overall_status=eq.running&updated_at=gte.2026-01-01&source=neq.import&source=not.like.import:%&content_entity_id=not.is.null&fetch_status=eq.completed&enrichment_status=in.(completed,skipped)&indexing_status=eq.pending&order=created_at.asc,id.asc&offset=0&limit=500",
        },
      ]
    `);
    expect((result as Array<{ id: string }>).map(({ id }) => id)).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  test("lists running entities in batches and pending embeddings", async () => {
    const entityIds = Array.from(
      { length: 201 },
      (_, index) => `page-${index}`,
    );
    const running = await runSearchStorage(
      { content_processing_requests: [{ content_entity_id: "page-1" }] },
      (storage) => storage.listRunningContentIndexingEntityIds(entityIds),
    );
    expect(running.requests).toHaveLength(2);
    expect(running.requests[1].request).toMatchInlineSnapshot(
      `"GET content_processing_requests?select=content_entity_id&overall_status=eq.running&indexing_status=in.(running,pending)&content_entity_id=in.(page-200)"`,
    );
    expect(running.result).toEqual(new Set(["page-1"]));

    const pending = await runSearchStorage(
      {
        content_search_chunks: [
          { content_entity_id: "page-1", embedding_user_id: "user-1" },
          { content_entity_id: "page-1", embedding_user_id: null },
          { content_entity_id: "page-2", embedding_user_id: null },
        ],
      },
      (storage) => storage.listEntitiesWithPendingSearchChunkEmbeddings(),
    );
    expect(pending.requests).toMatchInlineSnapshot(`
      [
        {
          "request": "GET content_search_chunks?select=content_entity_id,embedding_user_id&embedding_status=eq.pending&or=(model_version.is.null,embedding_updated_at.is.null)&order=content_entity_id.asc,id.asc&offset=0&limit=500",
        },
      ]
    `);
    expect(pending.result).toEqual([
      { entityId: "page-1", userId: "user-1" },
      { entityId: "page-2", userId: null },
    ]);
  });

  test("queues named-entity work and reads the embedding summary", async () => {
    const { requests, result } = await runSearchStorage(
      { get_content_embedding_queue_summary: [{ pending: 2 }] },
      async (storage) => {
        await storage.enqueueNamedEntityIndexingJob({
          entityId: "page",
          userId: "user-1",
          indexingGenerationId: "generation",
          maxAttempts: 3,
        });
        return storage.getContentEmbeddingQueueSummary({ entityId: "page" });
      },
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "body": {
            "p_entity_id": "page",
            "p_indexing_generation_id": "generation",
            "p_max_attempts": 3,
            "p_user_id": "user-1",
          },
          "request": "POST enqueue_named_entity_indexing_job",
        },
        {
          "body": {
            "p_entity_id": "page",
          },
          "request": "POST get_content_embedding_queue_summary",
        },
      ]
    `);
    expect(result).toEqual({ pending: 2 });
    await expect(
      createTestSearchDatabase().storage.getContentEmbeddingQueueSummary({
        entityId: "page",
      }),
    ).rejects.toThrow("Embedding queue summary was not returned");
  });

  test("runs the PDF embedding jobs of a document", async () => {
    const job = {
      entity_id: "pdf",
      user_id: null,
      chunk_index_start: 0,
      batch_limit: 10,
      status: "pending" as const,
      attempts: 0,
      max_attempts: 3,
    };
    const { requests, result } = await runSearchStorage(
      {
        pdf_embedding_jobs: [{ id: "job", ...job }],
        pdf_document_pages: [{ page_number: 1, text: "One" }],
      },
      async (storage) => {
        await storage.deletePdfEmbeddingJobs("pdf");
        const jobs = await storage.createPdfEmbeddingJobs([job]);
        await storage.updatePdfEmbeddingJob({
          jobId: "job",
          patch: { status: "running" },
        });
        return [
          jobs,
          await storage.getPdfEmbeddingJob("job"),
          await storage.getPdfDocumentPages("pdf"),
          await storage.countPdfDocumentPages("pdf"),
        ];
      },
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "request": "DELETE pdf_embedding_jobs?entity_id=eq.pdf",
        },
        {
          "body": [
            {
              "attempts": 0,
              "batch_limit": 10,
              "chunk_index_start": 0,
              "entity_id": "pdf",
              "max_attempts": 3,
              "status": "pending",
              "user_id": null,
            },
          ],
          "request": "POST pdf_embedding_jobs?columns="entity_id","user_id","chunk_index_start","batch_limit","status","attempts","max_attempts"&select=id",
        },
        {
          "body": {
            "status": "running",
          },
          "request": "PATCH pdf_embedding_jobs?id=eq.job",
        },
        {
          "request": "GET pdf_embedding_jobs?select=id,entity_id,user_id,chunk_index_start,batch_limit,status,attempts,max_attempts&id=eq.job",
        },
        {
          "request": "GET pdf_document_pages?select=page_number,text&content_entity_id=eq.pdf&order=page_number.asc&offset=0&limit=1000",
        },
        {
          "request": "HEAD pdf_document_pages?select=id&content_entity_id=eq.pdf",
        },
      ]
    `);
    expect(result).toEqual([
      [{ id: "job", ...job }],
      { id: "job", ...job },
      [{ page_number: 1, text: "One" }],
      1,
    ]);
  });

  test("maps chat messages for indexing", async () => {
    const { requests, result } = await runSearchStorage(
      {
        chat_thread_messages: [
          {
            id: "message",
            sequence: 1,
            role: "user",
            type: "text",
            created_at: "2026-01-01",
            thread_id: "thread",
            resource_id: "user-1",
            content: "Hello",
          },
        ],
      },
      (storage) => storage.getChatThreadMessages("thread"),
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "request": "GET chat_thread_messages?select=id,sequence,role,type,created_at,thread_id,resource_id,content&thread_id=eq.thread&is_draft=eq.false&order=sequence.asc&offset=0&limit=1000",
        },
      ]
    `);
    expect(result).toEqual([
      {
        id: "message",
        sequence: 1,
        role: "user",
        type: "text",
        createdAt: "2026-01-01",
        threadId: "thread",
        resourceId: "user-1",
        content: "Hello",
      },
    ]);
  });
});

describe("content entities for indexing", () => {
  test("reads relationships in both directions", async () => {
    const { requests, result } = await runSearchStorage(
      {
        content_entities_relationships: [
          { source_id: "note", target_id: "page" },
        ],
        user_content_entity_references: [{ target: { content_id: "post" } }],
      },
      async (storage) => [
        await storage.getRelationshipTargets("note", "reference"),
        await storage.getRelationshipTargets("note"),
        await storage.getRelationshipSources("page"),
        await storage.getRelationshipSourcesForTargets(["page"]),
        await storage.getRelationshipsInvolvingContentEntity("page"),
        await storage.getFirstRelationshipTarget("note"),
        await storage.getSavedSocialTargetIds("library"),
      ],
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "request": "GET content_entities_relationships?select=target_id&source_id=eq.note&relationship_type=eq.reference",
        },
        {
          "request": "GET content_entities_relationships?select=target_id&source_id=eq.note",
        },
        {
          "request": "GET content_entities_relationships?select=source_id&target_id=eq.page",
        },
        {
          "request": "GET content_entities_relationships?select=source_id,target_id&target_id=in.(page)",
        },
        {
          "request": "GET content_entities_relationships?select=source_id,target_id&or=(source_id.eq.page,target_id.eq.page)",
        },
        {
          "request": "GET content_entities_relationships?select=target_id&source_id=eq.note&limit=1",
        },
        {
          "request": "GET user_content_entity_references?select=target:user_content_entities!user_content_entity_references_target_owned_fk(content_id)&source_library_id=eq.library&social_reference_id=not.is.null",
        },
      ]
    `);
    expect(result).toEqual([
      ["page"],
      ["page"],
      ["note"],
      [{ source_id: "note", target_id: "page" }],
      [{ source_id: "note", target_id: "page" }],
      "page",
      ["post"],
    ]);
  });

  test("reads and updates content entities", async () => {
    const entity = {
      id: "page",
      type: "web",
      metadata: { title: "Page" },
      lifecycle_status: "ready",
      user_id: "user-1",
      external_id: "https://a.test",
    };
    const { requests, result } = await runSearchStorage(
      { content_entities: [entity], user_profiles: [{ id: "user-1" }] },
      async (storage) => {
        await storage.updateContentEntityMetadata({
          contentEntityId: "page",
          metadata: { title: "New" },
        });
        const lists = [
          await storage.getContentEntityMetadataByIds(["page"]),
          await storage.getContentEntitiesForSourceContext(["page"]),
          await storage.getContentEntitiesForAnnotation(["page"]),
          await storage.getSelectorRows(["page"]),
          await storage.getSelectorMetadataRows(["page"]),
        ];
        const rows = [
          await storage.getContentEntityIdentity("page"),
          await storage.findContentEntityByTypeAndExternalId({
            type: "web",
            externalId: "https://a.test",
          }),
          await storage.getContentEntityTypeAndMetadata("page"),
          await storage.getIndexingContentEntity("page"),
        ];
        expect(lists).toEqual(lists.map(() => [entity]));
        expect(rows).toEqual(rows.map(() => entity));
        return [
          await storage.getContentEntityUserId("page"),
          await storage.getExistingContentEntityIds(["page"]),
          await storage.getContentEntityId("page"),
          await storage.hasUserProfile("user-1"),
        ];
      },
    );
    expect(requests).toMatchInlineSnapshot(`
      [
        {
          "body": {
            "metadata": {
              "title": "New",
            },
          },
          "request": "PATCH content_entities?id=eq.page",
        },
        {
          "request": "GET content_entities?select=id,metadata&id=in.(page)",
        },
        {
          "request": "GET content_entities?select=id,type,metadata,external_id&id=in.(page)",
        },
        {
          "request": "GET content_entities?select=id,type,metadata&id=in.(page)",
        },
        {
          "request": "GET content_entities?select=id,metadata&id=in.(page)&type=eq.selector",
        },
        {
          "request": "GET content_entities?select=metadata&type=eq.selector&id=in.(page)",
        },
        {
          "request": "GET content_entities?select=id,type,user_id&id=eq.page",
        },
        {
          "request": "GET content_entities?select=id,metadata,lifecycle_status&type=eq.web&external_id=eq.https://a.test",
        },
        {
          "request": "GET content_entities?select=type,metadata&id=eq.page",
        },
        {
          "request": "GET content_entities?select=id,type,metadata,lifecycle_status,user_id,external_id&id=eq.page",
        },
        {
          "request": "GET content_entities?select=user_id&id=eq.page",
        },
        {
          "request": "GET content_entities?select=id&id=in.(page)",
        },
        {
          "request": "GET content_entities?select=id&id=eq.page",
        },
        {
          "request": "GET user_profiles?select=id&id=eq.user-1",
        },
      ]
    `);
    expect(result).toEqual(["user-1", ["page"], "page", true]);
  });

  test("answers null or false for content that is not there", async () => {
    const { storage } = createTestSearchDatabase();
    await expect(storage.getContentEntityUserId("page")).resolves.toBeNull();
    await expect(storage.getContentEntityId("page")).resolves.toBeNull();
    await expect(storage.getFirstRelationshipTarget("a")).resolves.toBeNull();
    await expect(storage.hasUserProfile("user-1")).resolves.toBe(false);
  });
});

test("a failed database request rejects each kind of call", async () => {
  const error = { error: "database is down" };
  const failing = (table: string) =>
    createTestSearchDatabase({ [table]: error }).storage;
  const calls: Array<
    [string, (storage: SearchStorageInterface) => Promise<unknown>]
  > = [
    ["content_entities", (s) => s.getContentEntityId("page")],
    ["content_entities", (s) => s.listUserSearchIndexTargets("user-1")],
    ["content_entities_relationships", (s) => s.getRelationshipTargets("a")],
    ["content_search_chunks", (s) => s.getSearchChunkTexts(["a"])],
    ["content_search_chunks", (s) => s.deleteSearchChunks(["a"])],
    ["pdf_embedding_jobs", (s) => s.deletePdfEmbeddingJobs("a")],
    ["pdf_document_pages", (s) => s.getPdfDocumentPages("a")],
    ["chat_thread_messages", (s) => s.getChatThreadMessages("a")],
    ["user_library_versions", (s) => s.getUserLibraryChangeMarker("a")],
    ["user_tags", (s) => s.getBrowseTags(["a"])],
    [
      "content_processing_requests",
      (s) => s.listRunningContentIndexingEntityIds(["a"]),
    ],
    ["qdrant_search_content_user_ids", (s) => s.getQdrantContentUserIds("a")],
  ];
  for (const [table, call] of calls) {
    await expect(call(failing(table)), table).rejects.toMatchObject({
      message: "database is down",
    });
  }
});
