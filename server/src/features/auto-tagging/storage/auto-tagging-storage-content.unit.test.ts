import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { AutoTaggingStorage } from "./auto-tagging-storage";
import { createRecordingDatabase, pages } from "./test-recording-database";

function storageWith(answers: Parameters<typeof createRecordingDatabase>[0]) {
  const { db, takeQueries } = createRecordingDatabase(answers);
  return { storage: new AutoTaggingStorage({ db }), takeQueries };
}

describe("AutoTaggingStorage content", () => {
  it("lists the saved library page by page, or by content ID", async () => {
    const saved = (index: number) => ({
      id: `l${index}`,
      content_id: `c${index}`,
      content_entities:
        index === 1
          ? null
          : [
              {
                id: `c${index}`,
                type: "web",
                metadata: { url: "https://a.test" },
              },
            ],
    });
    const library = storageWith({ user_content_entities: pages(1, saved) });
    const rows = await Effect.runPromise(
      library.storage.listSavedBackfillRows({ userId: "u1" }),
    );
    expect(rows).toHaveLength(1000);
    expect(rows[0]).toEqual({
      userLibraryId: "l0",
      contentEntityId: "c0",
      contentType: "web",
      contentTitle: "https://a.test",
    });
    expect(library.takeQueries()).toMatchInlineSnapshot(`
      [
        "user_content_entities | select(id, content_id, content_entities!inner(id, type, metadata)) | eq(user_id, u1) | order(id) | range(0, 999) | abortSignal({})",
        "user_content_entities | select(id, content_id, content_entities!inner(id, type, metadata)) | eq(user_id, u1) | order(id) | range(1000, 1999) | abortSignal({})",
      ]
    `);

    const some = storageWith({ user_content_entities: [saved(0)] });
    expect(
      await Effect.runPromise(
        some.storage.listSavedBackfillRows({
          userId: "u1",
          contentEntityIds: [],
        }),
      ),
    ).toEqual([]);
    expect(some.takeQueries()).toEqual([]);
    await Effect.runPromise(
      some.storage.listSavedBackfillRows({
        userId: "u1",
        contentEntityIds: ["c0"],
      }),
    );
    expect(some.takeQueries()).toMatchInlineSnapshot(`
      [
        "user_content_entities | select(id, content_id, content_entities!inner(id, type, metadata)) | eq(user_id, u1) | in(content_id, ["c0"]) | abortSignal({})",
      ]
    `);
  });

  it("gives only content that the user can read, with its library row", async () => {
    const { storage, takeQueries } = storageWith({
      "rpc:memex_accessible_content_ids": ["c1", "c2", "deleted"],
      content_entities: [
        { id: "c1", type: "web", metadata: { title: "One" } },
        { id: "c2", type: "", metadata: null },
      ],
      user_content_entities: [{ id: "l1", content_id: "c1" }],
    });
    expect(
      await Effect.runPromise(
        storage.listContentEntityBackfillRows({
          userId: "u1",
          contentEntityIds: ["c1", "c2", "secret"],
        }),
      ),
    ).toEqual([
      {
        userLibraryId: "l1",
        contentEntityId: "c1",
        contentType: "web",
        contentTitle: "One",
      },
      {
        userLibraryId: null,
        contentEntityId: "c2",
        contentType: "",
        contentTitle: "Saved content",
      },
    ]);
    expect(takeQueries()).toMatchInlineSnapshot(`
      [
        "rpc:memex_accessible_content_ids | args({"p_user_id":"u1","p_content_ids":["c1","c2","secret"]}) | abortSignal({})",
        "content_entities | select(id, type, metadata) | in(id, ["c1","c2","deleted"]) | abortSignal({})",
        "user_content_entities | select(id, content_id) | eq(user_id, u1) | in(content_id, ["c1","c2","deleted"]) | abortSignal({})",
      ]
    `);
  });

  it("reads what the content context needs", async () => {
    const { storage, takeQueries } = storageWith({
      content_entities: [{ id: "c1", type: "web", metadata: ["broken"] }],
      user_content_entity_tags: [{ tag_id: "t1" }, { tag_id: "t1" }],
      content_search_chunks: [
        { content_entity_id: "c1", text: " chunk ", ordinal: 0 },
        { content_entity_id: null, text: "orphan", ordinal: 1 },
      ],
      content_entities_relationships: [
        { target_id: "x", relationship_type: "reference" },
        { target_id: null, relationship_type: null },
      ],
      pdf_document_pages: [{ text: " page " }, { text: null }],
      user_content_entities: [
        { user_id: "u1", content_id: "c1" },
        { user_id: "u1", content_id: "c1" },
      ],
    });
    expect(await storage.getContentType("c1")).toBe("web");
    expect(await Effect.runPromise(storage.getContentEntityRow("c1"))).toEqual({
      id: "c1",
      type: "web",
      metadata: {},
    });
    expect(
      await storage.getContentTagIds({ userId: "u1", contentEntityId: "c1" }),
    ).toEqual(["t1"]);
    expect(
      await Effect.runPromise(storage.listIndexedChunkRows(["c1"])),
    ).toEqual([{ contentEntityId: "c1", text: "chunk" }]);
    expect(
      await Effect.runPromise(storage.listAnnotationReferenceTargetIds("c1")),
    ).toEqual(["x"]);
    expect(await Effect.runPromise(storage.listSelectorIds(["c1"]))).toEqual([
      "c1",
    ]);
    expect(
      await Effect.runPromise(storage.listRelationshipTargetIds(["c1"])),
    ).toEqual(["x"]);
    expect(await Effect.runPromise(storage.listPdfPageTexts("c1"))).toEqual([
      "page",
      "",
    ]);
    expect(await storage.getSavedUserIdsForContentEntity("c1")).toEqual(["u1"]);
    expect(
      await Effect.runPromise(storage.listUserLibraryContentEntityIds("u1")),
    ).toEqual(["c1"]);
    expect(takeQueries()).toMatchInlineSnapshot(`
      [
        "content_entities | select(type) | eq(id, c1) | maybeSingle()",
        "content_entities | select(id, type, metadata) | eq(id, c1) | abortSignal({}) | maybeSingle()",
        "user_content_entity_tags | select(tag_id) | eq(user_id, u1) | eq(content_entity_id, c1)",
        "content_search_chunks | select(content_entity_id, text:chunk_text, ordinal) | in(content_entity_id, ["c1"]) | not(chunk_type, like, %summary%) | order(ordinal, {"ascending":true}) | abortSignal({})",
        "content_entities_relationships | select(target_id, relationship_type) | eq(source_id, c1) | or(relationship_type.eq.reference,relationship_type.is.null) | abortSignal({})",
        "content_entities | select(id) | eq(type, selector) | in(id, ["c1"]) | abortSignal({})",
        "content_entities_relationships | select(target_id) | in(source_id, ["c1"]) | abortSignal({})",
        "pdf_document_pages | select(text, page_number) | eq(content_entity_id, c1) | order(page_number, {"ascending":true}) | abortSignal({})",
        "user_content_entities | select(user_id) | eq(content_id, c1)",
        "user_content_entities | select(content_id) | eq(user_id, u1) | order(id) | range(0, 999) | abortSignal({})",
      ]
    `);
  });

  it("gives the database error of each read", async () => {
    const error = new Error("database down");
    const { storage } = storageWith({
      content_entities: error,
      user_content_entities: error,
      content_processing_requests: error,
      "rpc:memex_accessible_content_ids": error,
    });
    const user = { userId: "u1", contentEntityIds: ["c1"] };
    await expect(storage.getContentType("c1")).rejects.toBe(error);
    await expect(
      Effect.runPromise(storage.listSavedBackfillRows(user)),
    ).rejects.toBe(error);
    await expect(
      Effect.runPromise(storage.listReadableContentEntityIds(user)),
    ).rejects.toBe(error);
    await expect(
      Effect.runPromise(storage.listAutoTaggingOutcomeRows(user)),
    ).rejects.toBe(error);
    await expect(
      Effect.runPromise(storage.listContentEntityRows(["c1"])),
    ).rejects.toBe(error);
  });
});
