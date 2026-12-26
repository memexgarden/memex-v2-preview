import { createTestBackend } from "../../core/tests/api";
import { holdRequests } from "../../core/tests/held-request";
import { QdrantSearchStorage } from "../storage/qdrant-search-storage";
import { QdrantSearchSyncStorage } from "../storage/qdrant-search-sync-storage";
import { QdrantSearchSyncLogic } from "./qdrant-search-sync-logic";

async function run() {
  const contentId = process.argv[2];
  if (!process.send || !contentId) throw new Error("Expected a forked writer");
  const backend = await createTestBackend();
  // All point writes have completed when cleanup starts. No request is in flight.
  const cleanup = holdRequests(
    ({ url, body }) =>
      url.includes("/points/delete") && body.includes(contentId),
  );
  const logic = new QdrantSearchSyncLogic({
    services: {},
    storage: {
      searchQdrant: new QdrantSearchStorage({
        endpoint: backend.stack.qdrantUrl,
        apiKey: backend.stack.qdrantApiKey,
        collection: backend.stack.qdrantCollection,
        fetch: cleanup.fetch,
      }),
      searchQdrantSync: new QdrantSearchSyncStorage({
        db: backend.serviceClient,
      }),
    },
  });
  let rounds = 0;
  const drain = logic.drain({ concurrency: 1, shouldStop: () => rounds++ > 0 });
  await Promise.race([
    cleanup.reached,
    drain.then((result) => {
      throw new Error(`Writer missed cleanup: ${JSON.stringify(result)}`);
    }),
  ]);
  process.send(contentId);
  await drain;
}

void run();
