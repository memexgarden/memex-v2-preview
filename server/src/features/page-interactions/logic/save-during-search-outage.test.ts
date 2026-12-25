/**
 * A save of indexed content while the search service is down. The database, its
 * triggers and Qdrant are real. Only the address of Qdrant changes.
 */
import { randomUUID } from "node:crypto";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import { expect, onTestFinished, test } from "vitest";
import type { AutoTagContentInput } from "../../auto-tagging/types";
import { autoTagContent } from "../../auto-tagging/handlers/auto-tag-content";
import {
  createAiPromptRulesKit,
  pointBackendCodeAtNamespace,
} from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { QdrantSearchStorage } from "../../search/storage/qdrant-search-storage";
import { saveContentEntity } from "./save-content-entity-logic";

const CLOSED_PORT = "http://127.0.0.1:1";

type SavedType = "instagram" | "pdf";

/** Content without a text, so that its tagging is one of the last steps. */
async function setUpIndexedContent(type: SavedType) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  const reader = await backend.createUser();
  const search = new QdrantSearchStorage({
    endpoint: backend.stack.qdrantUrl,
    apiKey: backend.stack.qdrantApiKey,
    collection: backend.stack.qdrantCollection,
  });
  await search.ensureCollection();

  const externalId = randomUUID();
  const url =
    type === "pdf"
      ? `https://example.com/${externalId}.pdf`
      : `https://www.instagram.com/p/${externalId}/`;
  const content = { type, external_id: externalId, url };
  const contentId =
    type === "pdf"
      ? randomUUID()
      : mapSharedContentIdDeterministicSync({ type, externalId });
  onTestFinished(async () => {
    await search.deleteContentPoints(contentId);
    await backend.db.query(
      "delete from public.content_entities where id = $1",
      [contentId],
    );
  });
  await backend.db.query(
    `insert into public.content_entities
       (id, type, external_id, metadata, lifecycle_status)
     values ($1, $2, $3, $4, 'indexing-done')`,
    [contentId, type, externalId, content],
  );
  await backend.db.query(
    `insert into public.qdrant_search_sync_queue
       (content_id, revision, indexed_revision) values ($1, 1, 1)`,
    [contentId],
  );
  await search.syncPoints([
    {
      id: randomUUID(),
      text: "Loops learn.",
      payload: {
        content_id: contentId,
        chunk_type: "text",
        revision: 1,
        user_ids: [],
      },
    },
  ]);

  const save = (qdrantUrl: string) => {
    process.env.QDRANT_URL = qdrantUrl;
    const services = createTestBackendServices();
    services.pdfIngestionRunner.initializePdfSource = async () => ({
      entity: {
        ...content,
        type: "pdf",
        id: contentId,
        contentEntityId: contentId,
        user_id: undefined,
        created_at: Date.now(),
        updated_at: Date.now(),
        status: "indexing-done",
      },
      contentEntityId: contentId,
      fingerprint: externalId,
      isNew: false,
    });
    const deps = {
      ...setupDatabaseDeps({ services }),
      userId: reader.id,
      invokeRegisteredFunction: (name: string, input: AutoTagContentInput) => {
        expect(name).toBe("auto-tag-content");
        return autoTagContent(input, deps);
      },
    } as unknown as FunctionHandlerDeps;
    return saveContentEntity(
      {
        data: content,
        skipFetchHydration: type !== "pdf",
        skipBilling: true,
      } as never,
      deps,
    );
  };
  const readState = async () => {
    const { rows } = await backend.db.query(
      `select
         (select count(*)::int from public.user_content_entities
           where user_id = $1 and content_id = $2) as saved,
         (select indexed_revision = revision
            from public.qdrant_search_sync_queue
           where content_id = $2) as "isSearchCurrent",
         (select json_agg(json_build_object(
             'overall', overall_status, 'indexing', indexing_status,
             'tagging', auto_tagging_status, 'failed', last_error_stage, 'error', indexing_error)
             order by created_at)
            from public.content_processing_requests
           where user_id = $1) as requests`,
      [reader.id, contentId],
    );
    const found = await backend.qdrantPoints({
      must: [
        { key: "content_id", match: { value: contentId } },
        { key: "user_ids", match: { any: [reader.id] } },
      ],
    });
    return { ...rows[0], found: found.length };
  };
  return { backend, contentId, reader, readState, save };
}

test("a save that search missed ends its other steps, fails and is complete after a repeat", async () => {
  const { backend, readState, save } = await setUpIndexedContent("instagram");

  await expect(save(CLOSED_PORT)).rejects.toThrow("fetch failed");
  const missed = {
    overall: "failed",
    indexing: "failed",
    tagging: "skipped",
    failed: "indexing",
    error: "fetch failed",
  };
  expect(await readState()).toEqual({
    saved: 1,
    isSearchCurrent: false,
    requests: [missed],
    found: 0,
  });

  // The clients repeat a rejected save. Nothing else repeats the search update.
  await save(backend.stack.qdrantUrl);
  expect(await readState()).toEqual({
    saved: 1,
    isSearchCurrent: true,
    requests: [
      missed,
      {
        overall: "completed",
        indexing: "skipped",
        tagging: "skipped",
        failed: null,
        error: null,
      },
    ],
    found: 1,
  });
}, 60_000);

test.each(["instagram", "pdf"] as const)(
  "%s content that search missed still gets the tags of its rules",
  async (type) => {
    const { backend, contentId, reader, readState, save } =
      await setUpIndexedContent(type);
    const rules = createAiPromptRulesKit(backend);
    const tagId = await rules.createTag(reader, "Saved");
    await rules.createRule(reader, {
      add_tag_ids: [tagId],
      condition_expression: { type: "contentType", contentType: type },
    });

    await expect(save(CLOSED_PORT)).rejects.toThrow("fetch failed");

    await backend.waitFor(
      async () => (await rules.contentTags(reader, contentId)).length > 0,
      { description: "the tag of the rule", timeoutMs: 20_000 },
    );
    expect(await rules.contentTags(reader, contentId)).toMatchObject([
      { tag_id: tagId },
    ]);
    expect(await readState()).toMatchObject({
      saved: 1,
      isSearchCurrent: false,
      requests: [
        { overall: "failed", indexing: "failed", error: "fetch failed" },
      ],
      found: 0,
    });
  },
  60_000,
);
