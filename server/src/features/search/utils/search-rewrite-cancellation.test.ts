import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { OpenRouterCallOptions } from "../../open-router/types";
import { runSearchFlow } from "./search-workflow";
import { createSearchWorld, testDocuments } from "./test-search-world";

const input = {
  query: "how does sourdough bread rise when the kitchen is cold",
  limit: 3,
  rewriteQuery: true,
};
const rewrite = { embeddingQuery: "bread rising", detectedContentTypes: [] };

beforeEach(() => {
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const requestOf = (client: AbortController) => ({
  request: new Request("https://api.test/search", { signal: client.signal }),
});

/** A model call that its signal or `answer` ends. */
function holdModelCall<T>(value: T) {
  const signals: Array<AbortSignal | undefined> = [];
  const held = Promise.withResolvers<T>();
  const call = (
    _query: string,
    _billingContext: unknown,
    options?: OpenRouterCallOptions,
  ) => {
    signals.push(options?.signal);
    options?.signal?.addEventListener("abort", () =>
      held.reject(new Error("The model call stopped")),
    );
    return held.promise;
  };
  return { signals, call, answer: () => held.resolve(value) };
}

test.each([
  { name: "rewriteSearchQuery", others: {} },
  { name: "translateQuery", others: { rewriteSearchQuery: undefined } },
])("a client that leaves stops $name", async ({ name, others }) => {
  const { signals, call } = holdModelCall(undefined);
  const world = createSearchWorld({
    documents: testDocuments(4),
    services: { openRouter: { ...others, [name]: call } },
  });
  const client = new AbortController();
  const outcome = expect(
    runSearchFlow(input, world.deps(requestOf(client))),
  ).rejects.toThrow("This operation was aborted");
  await vi.waitFor(() => expect(signals).toHaveLength(1));

  client.abort();

  await outcome;
  await vi.waitFor(() => expect(signals[0]?.aborted).toBe(true));
  await new Promise((resolve) => setImmediate(resolve));
  expect(signals).toHaveLength(1);
  expect(world.reported).toEqual([]);
  expect(world.inputs("logger.warn")).toEqual([]);
  expect(world.inputs("search.upsertRewriteCacheEntry")).toEqual([]);
  expect(world.retrievals()).toEqual([]);
});

test("a rewrite continues for the client that stays", async () => {
  const { signals, call, answer } = holdModelCall(rewrite);
  const world = createSearchWorld({
    documents: testDocuments(4),
    services: { openRouter: { rewriteSearchQuery: call } },
  });
  const [first, second] = [new AbortController(), new AbortController()];
  const left = expect(
    runSearchFlow(input, world.deps(requestOf(first))),
  ).rejects.toThrow("This operation was aborted");
  const stayed = runSearchFlow(input, world.deps(requestOf(second)));
  await vi.waitFor(() => expect(signals).toHaveLength(1));

  first.abort();
  await left;
  expect(signals[0]?.aborted).toBe(false);
  answer();

  expect((await stayed).meta.searchRewriteStatus).toBe("llm_succeeded");
  expect(signals).toHaveLength(1);
});

test("a client that leaves does not stop the write of a paid rewrite", async () => {
  const saved = Promise.withResolvers<void>();
  const world = createSearchWorld({
    documents: testDocuments(4),
    services: { openRouter: { rewriteSearchQuery: async () => rewrite } },
    storage: { search: { upsertRewriteCacheEntry: () => saved.promise } },
  });
  const client = new AbortController();
  const outcome = expect(
    runSearchFlow(input, world.deps(requestOf(client))),
  ).rejects.toThrow("This operation was aborted");
  await vi.waitFor(() =>
    expect(world.inputs("search.upsertRewriteCacheEntry")).toHaveLength(1),
  );

  client.abort();
  saved.resolve();
  await outcome;

  const next = await runSearchFlow(input, world.deps());
  expect(next.results).toHaveLength(3);
  expect(world.inputs("openRouter.rewriteSearchQuery")).toHaveLength(1);
  expect(world.reported).toEqual([]);
});

test("a model call that throws at once also uses the query as it is", async () => {
  const world = createSearchWorld({
    documents: testDocuments(4),
    services: {
      openRouter: {
        rewriteSearchQuery: () => {
          throw new Error("the model is down");
        },
      },
    },
  });

  const { meta } = await runSearchFlow(input, world.deps());

  expect(meta.searchRewriteStatus).toBe("llm_failed_fallback");
  expect(world.reported).toMatchObject([
    { context: "search:rewrite-deterministic-fallback" },
  ]);
});

test("a rewrite that cannot be read fails the search", async () => {
  const world = createSearchWorld({
    documents: testDocuments(4),
    services: {
      openRouter: {
        rewriteSearchQuery: async () => ({ ...rewrite, embeddingQuery: null }),
      },
    },
  });

  await expect(runSearchFlow(input, world.deps())).rejects.toThrow(TypeError);
});
