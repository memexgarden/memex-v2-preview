import { Effect } from "effect";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { prepareSearchRequest } from "../utils/prepare-search-request";
import { findSpeculativePrefetch } from "../utils/search-prefetch";
import {
  contentIdOf,
  createSearchWorld,
  testDocuments,
} from "../utils/test-search-world";
import { SearchContentApiLogic } from "./search-content-api-logic";
import { StreamSearchLogic } from "./stream-search-logic";

type World = ReturnType<typeof createSearchWorld>;

beforeEach(() => {
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const requestOf = (client: AbortController) => ({
  request: new Request("https://api.test/search", { signal: client.signal }),
});
const settled = () => new Promise((resolve) => setImmediate(resolve));

/** Work that waits. Its signal or the test ends it. */
function hold() {
  const signals: Array<AbortSignal | undefined> = [];
  const release = Promise.withResolvers<void>();
  const wait = (signal?: AbortSignal) => {
    signals.push(signal);
    signal?.addEventListener("abort", () =>
      release.reject(new Error("The work stopped")),
    );
    return release.promise;
  };
  return { signals, wait, release: release.resolve };
}

/** A library whose retrieval waits. */
function heldRetrieval() {
  const base = createSearchWorld({ documents: testDocuments(5) });
  const held = hold();
  const world = createSearchWorld({
    documents: testDocuments(5),
    workflow: {
      retrieve: async (input) => {
        await held.wait(input.signal);
        return base.searchWorkflow.retrieve(input);
      },
    },
  });
  return { world, held };
}

const stream = (world: World, input = {}) => {
  const deps = world.deps(requestOf(new AbortController()));
  return new StreamSearchLogic(deps).execute(
    { query: "bread", limit: 2, ...input },
    deps,
  );
};
const eventTypes = async (response: Response) =>
  (await response.text())
    .trim()
    .split("\n")
    .map((line) => (JSON.parse(line) as { type?: string }).type);

test.each([
  { page: "the first page", input: {} },
  { page: "a page without a session", input: { persistSearchSession: false } },
])("a closed stream stops the search of $page", async ({ input }) => {
  const { world, held } = heldRetrieval();
  const response = await stream(world, input);
  await vi.waitFor(() => expect(held.signals).toHaveLength(1));
  const callsBefore = world.calls.length;

  await response.body?.cancel();

  await vi.waitFor(() => expect(held.signals[0]?.aborted).toBe(true));
  await settled();
  expect(
    world.calls.slice(callsBefore).filter(({ call }) => call !== "logger.warn"),
  ).toEqual([]);
  expect(world.reported).toEqual([]);
});

test("a closed stream leaves the search of another stream", async () => {
  const { world, held } = heldRetrieval();
  const [closed, open] = await Promise.all([stream(world), stream(world)]);
  await vi.waitFor(() => expect(held.signals).toHaveLength(1));

  await closed.body?.cancel();
  await settled();
  expect(held.signals[0]?.aborted).toBe(false);
  held.release();

  expect(await eventTypes(open)).toEqual(["results", "complete", undefined]);
  expect(world.retrievals()).toHaveLength(1);
});

test("a stream that closes after its results keeps the ranked list", async () => {
  const world = createSearchWorld({
    documents: testDocuments(5),
    runtime: { recordUserQueryEvent: async () => "event" },
  });
  const reader = (await stream(world)).body!.getReader();
  await reader.read();

  await reader.cancel();

  // The next page is ready before a client requests it.
  await vi.waitFor(() =>
    expect(
      world
        .inputs<[string, string[]]>("search.getRankedPageEntities")
        .map(([, contentIds]) => contentIds),
    ).toContainEqual(["doc-3", "doc-4"].map(contentIdOf)),
  );
  expect(world.reported).toEqual([]);
});

/** The search API whose response reads run `reads`. */
function api(reads: {
  entities?: () => Promise<void>;
  bodies?: (signal: AbortSignal) => Promise<void>;
  normalize?: () => Promise<void>;
}) {
  const steps: string[] = [];
  const world = createSearchWorld({
    documents: testDocuments(2),
    storage: {
      contentBodies: {
        hydrateManyBodies: (entities: unknown[]) =>
          Effect.tryPromise({
            try: async (signal) => {
              steps.push("bodies");
              await reads.bodies?.(signal);
              return entities;
            },
            catch: (error) => error,
          }),
      },
      pageInteractions: {
        getDirectContentEntitiesByIds: async () => {
          steps.push("entities");
          await reads.entities?.();
          return [];
        },
      },
    },
    runtime: {
      normalizeWebContentEntitiesForResponse: async (entities: unknown[]) => {
        steps.push("normalize");
        await reads.normalize?.();
        return entities;
      },
    },
  });
  const client = new AbortController();
  const deps = world.deps(requestOf(client));
  const search = () =>
    new SearchContentApiLogic({ ...deps, logResponseTiming: false }).execute(
      { query: "bread", responseMode: "full" },
      deps,
    );
  return { client, search, steps };
}

const steps = ["entities", "bodies", "normalize"] as const;

test.each(steps)(
  "a client that leaves during the read of %s starts no next read",
  async (current) => {
    const held = hold();
    const world = api({ [current]: () => held.wait() });
    const outcome = expect(world.search()).rejects.toThrow(
      RequestCancelledError,
    );
    await vi.waitFor(() => expect(held.signals).toHaveLength(1));

    world.client.abort();
    await outcome;
    held.release();
    await settled();

    expect(world.steps).toEqual(steps.slice(0, steps.indexOf(current) + 1));
  },
);

test.each(steps)("a failed read of %s fails the search", async (current) => {
  const world = api({
    [current]: async () => {
      throw new Error("the read is down");
    },
  });

  await expect(world.search()).rejects.toThrow("the read is down");
});

/** Prepares a search whose early read of its scope runs `read`. */
async function earlyScope(read: (signal?: AbortSignal) => Promise<unknown>) {
  const world = createSearchWorld({
    documents: testDocuments(3),
    services: {
      search: {
        executeSearchRpc: ({ signal }: { signal?: AbortSignal }) =>
          read(signal),
      },
    },
  });
  const client = new AbortController();
  const prepared = await prepareSearchRequest(
    { query: "bread", limit: 2 },
    world.deps(requestOf(client)),
  );
  return { client, scope: findSpeculativePrefetch(prepared)!.scope! };
}

test("a client that leaves stops the early read of the scope", async () => {
  const held = hold();
  const { client, scope } = await earlyScope(held.wait);
  expect(held.signals).toHaveLength(1);

  client.abort();

  expect(held.signals[0]?.aborted).toBe(true);
  await expect(scope.resolve()).rejects.toThrow(RequestCancelledError);
});

test.each([
  {
    failure: "a failed read",
    read: () => Promise.reject(new Error("no scope")),
  },
  { failure: "an unreadable scope", read: async () => "no scope" },
])("the search gets the error of $failure", async ({ read }) => {
  const { scope } = await earlyScope(read);
  await settled();

  await expect(scope.resolve()).rejects.toThrow();
});
