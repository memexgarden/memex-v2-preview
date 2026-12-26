/**
 * A paid rewrite whose classification does not finish. The cache and its
 * storage are real, on an isolated database. Only the models are not.
 */
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { openIsolatedDatabase } from "../../core/tests/isolated-database";
import { createTestBackendServices } from "../../core/tests/test-services";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import type { JevSearchClassification } from "../logic/types";
import { SearchStorage } from "../storage/search-storage";
import { createDirectSearchQueries } from "./pg-direct";
import { SearchL1Cache } from "./search-l1-cache";
import { buildSearchRewriteCacheContext } from "./search-rewrite-cache";
import { resolveSearchRewriteDecision } from "./search-rewrite-decision";
import { resolveSearchRewritePlanning } from "./search-rewrite-planning";

const queryText = "effect of rye flour on sourdough bread";
const classified = {
  detectedContentTypes: [],
  model: "test-model",
  source: "typesafe",
  probabilities: {},
} as unknown as JevSearchClassification;

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);

afterAll(() => database?.close());

async function setup() {
  const userId = await database.createUser();
  const { db } = database;
  const services = createTestBackendServices({ db });
  const rewriteSearchQuery = vi.fn(async () => ({
    embeddingQuery: "rye sourdough",
    detectedContentTypes: [],
  }));
  /** One search, with a memory cache that no other search filled. */
  const rewrite = async (
    classifyQuery: (signal: AbortSignal) => Promise<JevSearchClassification>,
    signal = new AbortController().signal,
  ) => {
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
    const cache = await buildSearchRewriteCacheContext({
      deps,
      userId,
      queryText,
      searchMode: "hybrid",
    });
    return runBoundaryEffect(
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
        openRouter: { rewriteSearchQuery },
        cache,
        classifyQuery,
      }),
      { signal },
    );
  };
  return {
    rewrite,
    rewriteSearchQuery,
    storedRewrites: () =>
      database.query<{ query: string; rewrite: string }>(
        `select normalized_query as query, rewrite_result->>'embeddingQuery' as rewrite
           from public.search_rewrite_cache where user_id = $1`,
        [userId],
      ),
  };
}

const stored = [{ query: queryText, rewrite: "rye sourdough" }];

test("a stopped search keeps the rewrite that it paid for", async () => {
  const world = await setup();
  const client = new AbortController();
  const classify = vi.fn(
    (signal: AbortSignal) =>
      new Promise<JevSearchClassification>((_resolve, reject) => {
        signal.addEventListener("abort", () =>
          reject(new Error("The model call stopped")),
        );
      }),
  );
  const outcome = expect(
    world.rewrite(classify, client.signal),
  ).rejects.toThrow(RequestCancelledError);
  await vi.waitFor(() => {
    expect(world.rewriteSearchQuery).toHaveResolved();
    expect(classify).toHaveBeenCalledOnce();
  });

  client.abort();
  await outcome;

  expect(await world.storedRewrites()).toEqual(stored);
  expect(world.rewriteSearchQuery).toHaveBeenCalledOnce();
  expect(classify).toHaveBeenCalledOnce();

  const next = await world.rewrite(async () => classified);
  expect(next.metadata.debug?.cache?.status).toBe("hit");
  expect(next.jevClassification).toMatchObject({ model: "test-model" });
  expect(world.rewriteSearchQuery).toHaveBeenCalledOnce();
});

test("a failed classification keeps the rewrite that was paid for", async () => {
  const world = await setup();

  await expect(
    world.rewrite(async () => {
      throw new Error("the classifier is down");
    }),
  ).rejects.toThrow("the classifier is down");

  expect(await world.storedRewrites()).toEqual(stored);
});

test("a search that stops before its rewrite answers stores nothing", async () => {
  const world = await setup();
  const client = new AbortController();
  world.rewriteSearchQuery.mockImplementation(() => new Promise(() => {}));
  const outcome = expect(
    world.rewrite(async () => classified, client.signal),
  ).rejects.toThrow(RequestCancelledError);
  await vi.waitFor(() =>
    expect(world.rewriteSearchQuery).toHaveBeenCalledOnce(),
  );

  client.abort();
  await outcome;

  expect(await world.storedRewrites()).toEqual([]);
});
