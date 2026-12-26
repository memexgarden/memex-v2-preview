import { Effect } from "effect";
import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from "@app/common/features/demo-mode/types";
import { localDevelopmentEnvironment } from "../../launcher/config.mjs";
import { buildCanonicalChunkSpecsForIndexing } from "../../src/features/search/indexing/shared/canonical-chunks";
import { attempt } from "../../src/features/core/utils/attempt";
import { runBoundaryEffect } from "../../src/features/core/utils/boundary-effect";
import { persistSelectorChunks } from "../../src/features/search/indexing/shared/selector-chunks";
import type { FunctionHandlerDeps } from "../../src/features/core/handlers/types";
import { setupDatabaseDeps } from "../../src/features/core/live/setup-deps";

const setupLocalDeps = Effect.fnUntraced(function* () {
  const env = yield* attempt((): Promise<Record<string, string>> =>
    localDevelopmentEnvironment(),
  );
  for (const url of [
    env.MEMEX_API_URL,
    env.MEMEX_INTERNAL_REST_URL,
    env.MEMEX_INTERNAL_STORAGE_URL,
    env.QDRANT_URL,
  ]) {
    if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
      return yield* Effect.fail(
        new Error("Demo search seeding requires a local backend"),
      );
    }
  }
  Object.assign(process.env, env, {
    MEMEX_SOCIAL_PROVIDER_MODE: "disabled",
    MEMEX_STORAGE_KEY: env.MEMEX_SERVICE_ROLE_KEY,
    MEMEX_PUBLIC_API_URL: env.MEMEX_API_URL,
    MEMEX_INTERNAL_URL: env.MEMEX_API_URL,
  });
  const deps: FunctionHandlerDeps = {
    ...setupDatabaseDeps(),
    userId: LOCAL_LANDING_DEMO_OWNER_USER_ID,
    getApiUrl: () => env.MEMEX_API_URL,
    request: new Request(env.MEMEX_API_URL),
  };
  return deps;
});

// The collection is made also without the items, because a write to a missing
// collection fails with HTTP 404.
const seedDemoSearch = Effect.fnUntraced(function* ({
  items,
}: {
  items: boolean;
}) {
  const deps = yield* setupLocalDeps();
  const { db, storage } = deps;
  const userId = LOCAL_LANDING_DEMO_OWNER_USER_ID;
  const qdrant = storage.searchQdrant;
  if (!qdrant) {
    return yield* Effect.fail(new Error("Demo search requires local Qdrant"));
  }
  yield* qdrant.ensureCollection();
  if (!items) return;

  const { data: library } = yield* attempt(() =>
    db
      .from("user_content_entities")
      .select("id, content_entities!inner(id, type, external_id, metadata)")
      .eq("user_id", userId)
      .not("content_entities.type", "in", "(selector,chatThread)")
      .throwOnError(),
  );
  if (!library.length) return;

  let indexed = 0;
  for (const { id: libraryId, content_entities: entity } of library) {
    const { id, type, external_id, metadata } = entity;
    const readChunks = attempt(() =>
      storage.search.getSearchChunks({ contentEntityId: id }),
    );
    let chunks = yield* readChunks;
    if (!chunks.length) {
      const row = yield* storage.contentBodies.hydrateBodiesEffect(
        { id, type, ...(metadata as Record<string, unknown>) },
        { html: true, transcripts: true },
      );
      const selectorChunks = yield* buildCanonicalChunkSpecsForIndexing({
        deps,
        contentEntityId: id,
        contentType: type,
        externalId: external_id,
        row,
        userId,
      });
      if (!selectorChunks.length) continue;
      // Preserve the seeded reader anchors and enqueue no AI jobs.
      yield* persistSelectorChunks({
        deps,
        userId,
        parentContentEntityId: id,
        parentLibraryId: libraryId,
        parentContentType: type,
        skipStaleCleanup: true,
        selectorChunks,
      });
      chunks = yield* readChunks;
    } else {
      // A previous run may have stopped between persistence and sync.
      const { data: queue } = yield* attempt(() =>
        db
          .from("qdrant_search_sync_queue")
          .select("revision, indexed_revision")
          .eq("content_id", id)
          .single()
          .throwOnError(),
      );
      if (queue.revision === queue.indexed_revision) continue;
    }
    yield* deps.searchWorkflow.syncSearchContentChunks({
      entityId: id,
      chunks,
    });
    indexed++;
  }
  console.log(`Indexed ${indexed} local landing demo items`);
});

runBoundaryEffect(
  seedDemoSearch({ items: !process.argv.includes("--collection-only") }),
).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
