import { indexContentEffect } from "../utils/index-content-worker";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { holdRequests } from "../../core/tests/held-request";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import { resumeContentIndexing } from "../utils/resume-content-indexing";

async function run() {
  const [processingRequestId, userId, contentId, changeRevision] =
    process.argv.slice(2);
  if (!process.send || !processingRequestId || !userId)
    throw new Error("Expected a forked embedding writer");
  const backend = await createTestBackend();
  if (
    process.env.MEMEX_API_URL !== backend.stack.apiUrl ||
    process.env.QDRANT_URL !== backend.stack.qdrantUrl
  )
    throw new Error("Embedding writer must use the test namespace");
  const openRouter = new TestOpenRouterService();
  // The dense vectors land together, but each chunk gets its own checkpoint.
  let writes = 0;
  const second = holdRequests(
    ({ url }) =>
      url.includes("/rpc/write_missing_search_chunk_embedding") &&
      ++writes === 2,
  );
  let reads = 0;
  const deps = {
    ...setupDatabaseDeps({
      services: createTestBackendServices({ openRouter }),
      fetch: async (input, init) => {
        const response = await second.fetch(input, init);
        if (
          changeRevision &&
          response.url.includes("/qdrant_search_sync_queue?") &&
          response.ok
        ) {
          // The first read verifies the old point. The second prepares the new revision.
          if (++reads === 1)
            await backend.db.query(
              "select public.enqueue_qdrant_search_content($1)",
              [changeRevision],
            );
          if (reads === 2)
            await backend.db.query(
              "update public.content_search_chunks set metadata = metadata - 'embeddingDigest' where content_entity_id = $1",
              [changeRevision],
            );
        }
        return response;
      },
    }),
    userId,
    isServiceRequest: true,
    request: new Request(backend.stack.apiUrl),
    getApiUrl: () => backend.stack.apiUrl,
  };
  const indexing = contentId
    ? runBoundaryEffect(
        indexContentEffect({ content_entity_id: contentId, force: true }, deps),
      )
    : resumeContentIndexing({ processingRequestId, deps });
  await Promise.race([
    second.reached,
    indexing.then(() => {
      throw new Error("Indexing ended before the second checkpoint");
    }),
  ]);
  process.send(openRouter.embeddingInputs);
  await indexing;
}

void run();
