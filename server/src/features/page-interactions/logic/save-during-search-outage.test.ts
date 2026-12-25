/**
 * A save of an indexed post while the search service is down. The database, its
 * triggers and Qdrant are real. Only the address of Qdrant changes.
 */
import { randomUUID } from "node:crypto";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import { expect, onTestFinished, test } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { QdrantSearchStorage } from "../../search/storage/qdrant-search-storage";
import { saveContentEntity } from "./save-content-entity-logic";

const CLOSED_PORT = "http://127.0.0.1:1";

test("a save that search missed ends its other steps, fails and is complete after a repeat", async () => {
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
  const post = {
    type: "instagram" as const,
    external_id: externalId,
    url: `https://www.instagram.com/p/${externalId}/`,
  };
  const postId = mapSharedContentIdDeterministicSync({
    type: "instagram",
    externalId,
  });
  onTestFinished(async () => {
    await search.deleteContentPoints(postId);
    await backend.db.query(
      "delete from public.content_entities where id = $1",
      [postId],
    );
  });
  // Without a text, the tagging is one of the last steps.
  await backend.db.query(
    `insert into public.content_entities
       (id, type, external_id, metadata, lifecycle_status)
     values ($1, 'instagram', $2, $3, 'indexing-done')`,
    [postId, externalId, post],
  );
  await backend.db.query(
    `insert into public.qdrant_search_sync_queue
       (content_id, revision, indexed_revision) values ($1, 1, 1)`,
    [postId],
  );
  await search.syncPoints([
    {
      id: randomUUID(),
      text: "Loops learn.",
      payload: {
        content_id: postId,
        chunk_type: "text",
        revision: 1,
        user_ids: [],
      },
    },
  ]);

  const save = (qdrantUrl: string) => {
    process.env.QDRANT_URL = qdrantUrl;
    const deps = {
      ...setupDatabaseDeps({ services: createTestBackendServices() }),
      userId: reader.id,
    } as unknown as FunctionHandlerDeps;
    return saveContentEntity(
      {
        data: post,
        skipFetchHydration: true,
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
      [reader.id, postId],
    );
    const found = await backend.qdrantPoints({
      must: [
        { key: "content_id", match: { value: postId } },
        { key: "user_ids", match: { any: [reader.id] } },
      ],
    });
    return { ...rows[0], found: found.length };
  };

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
