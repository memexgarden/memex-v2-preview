import { createClient } from "@supabase/supabase-js";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { expect, onTestFinished, test, vi } from "vitest";
import type { BackendDatabase } from "../../core/database/database";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createTestBackend } from "../../core/tests/api";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { SearchStorage } from "../storage/search-storage";
import { createDirectSearchQueries } from "./pg-direct";
import { SearchL1Cache } from "./search-l1-cache";
import { buildSearchRewriteCacheContext } from "./search-rewrite-cache";
import { resolveSearchRewriteDecision } from "./search-rewrite-decision";
import { resolveSearchRewritePlanning } from "./search-rewrite-planning";

const queryText = "effect of rye flour on sourdough bread";

/** Rewrites one query. The test decides when the cache write reaches the database. */
async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const writeStarted = Promise.withResolvers<void>();
  const releaseWrite = Promise.withResolvers<void>();
  const send = withMemexApiRequests(fetch, [backend.stack.baseUrl]);
  const db = createClient<BackendDatabase>(
    backend.stack.baseUrl,
    backend.stack.serviceRoleKey,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          if (init?.method === "POST") {
            writeStarted.resolve();
            await releaseWrite.promise;
          }
          return send(input, init);
        },
      },
    },
  );
  const openRouter = new TestOpenRouterService({
    translateQueryByInput: { [queryText]: "rye sourdough" },
  });
  const services = createTestBackendServices({ db, openRouter });
  const deps = {
    services,
    storage: {
      search: new SearchStorage({
        db,
        directQueries: createDirectSearchQueries(() => undefined),
      }),
    },
    searchWorkflow: {
      cache: new SearchL1Cache({
        ttl: 60_000,
        embeddingMaxEntries: 10,
        rewriteMaxEntries: 10,
      }),
    },
  } as unknown as FunctionHandlerDeps;
  const rewrite = async (signal: AbortSignal) =>
    runBoundaryEffect(
      resolveSearchRewritePlanning({
        logger: services.logger,
        backendSentry: services.backendSentry,
        queryText,
        shouldRewriteQuery: true,
        decision: resolveSearchRewriteDecision({
          query: queryText,
          mode: "always",
          legacyShouldRewrite: true,
        }),
        billingContext: {
          billingScope: "content_entity_processing",
          processingJobId: "job",
        },
        openRouter,
        cache: await buildSearchRewriteCacheContext({
          deps,
          userId: user.id,
          queryText,
          searchMode: "hybrid",
        }),
      }),
      { signal },
    );
  const storedRewrites = async () => {
    const { rows } = await backend.db.query(
      "select normalized_query from public.search_rewrite_cache where user_id = $1",
      [user.id],
    );
    return rows;
  };
  return { rewrite, storedRewrites, writeStarted, releaseWrite };
}

test("a client that leaves does not stop the write of a paid rewrite", async () => {
  const world = await setup();
  const client = new AbortController();
  const outcome = expect(world.rewrite(client.signal)).rejects.toThrow(
    RequestCancelledError,
  );
  await world.writeStarted.promise;
  expect(await world.storedRewrites()).toEqual([]);

  client.abort();
  world.releaseWrite.resolve();
  await outcome;

  expect(await world.storedRewrites()).toEqual([
    { normalized_query: queryText },
  ]);
  const next = await world.rewrite(new AbortController().signal);
  expect(next.metadata.debug?.cache?.status).toBe("hit");
});
