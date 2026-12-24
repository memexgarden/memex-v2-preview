import { Effect } from "effect";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SearchFlowInput } from "../logic/types";
import { runSearchFlow } from "./search-workflow";
import {
  contentIdOf,
  createSearchWorld,
  testDocuments,
} from "./test-search-world";

type World = ReturnType<typeof createSearchWorld>;
type FlowOptions = NonNullable<Parameters<typeof runSearchFlow>[2]>;

const ids = (output: { results: Array<{ id: string }> }) =>
  output.results.map(({ id }) => id);

/** Runs one search and then the list builds that it leaves for later. */
async function search(
  world: World,
  input: SearchFlowInput,
  options: FlowOptions = {},
) {
  const builds: Array<() => Promise<void>> = [];
  const output = await runSearchFlow({ limit: 2, ...input }, world.deps(), {
    onSearchSessionBuild: (build) => void builds.push(build),
    ...options,
  });
  for (const build of builds) await build();
  return output;
}

beforeEach(() => {
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test("later pages come from the ranked list of the first search", async () => {
  const world = createSearchWorld({ documents: testDocuments(7) });

  const first = await search(world, { query: "bread" });
  const second = await search(world, {
    query: "bread",
    offset: 2,
    searchSessionId: first.meta.searchSessionId,
  });

  expect(ids(first)).toEqual(["doc-1", "doc-2"]);
  expect(first.meta).toMatchObject({ hasMore: true, nextOffset: 2 });
  expect(ids(second)).toEqual(["doc-3", "doc-4"]);
  expect(second.meta).toMatchObject({
    searchSessionReused: true,
    searchSessionId: first.meta.searchSessionId,
    hasMore: true,
    nextOffset: 4,
  });
  expect(world.retrievals()).toHaveLength(1);
});

test("the first search loads the second page before it is requested", async () => {
  const world = createSearchWorld({ documents: testDocuments(7) });

  await search(world, { query: "bread" });

  expect(
    world
      .inputs<[string, string[]]>("search.getRankedPageEntities")
      .map(([, contentIds]) => contentIds),
  ).toEqual([
    ["doc-1", "doc-2"].map(contentIdOf),
    ["doc-3", "doc-4"].map(contentIdOf),
  ]);
});

test("a library change makes the ranked list unusable", async () => {
  const world = createSearchWorld({ documents: testDocuments(7) });
  const first = await search(world, { query: "bread" });

  world.world.marker = "1";
  const second = await search(world, {
    query: "bread",
    offset: 2,
    searchSessionId: first.meta.searchSessionId,
  });

  expect(ids(second)).toEqual(["doc-3", "doc-4"]);
  expect(second.meta).toMatchObject({ searchSessionRebuilt: true });
  expect(world.retrievals().length).toBeGreaterThan(1);
});

test("a content type filter narrows the ranked list without a new retrieval", async () => {
  const documents = testDocuments(6).map((document, index) => ({
    ...document,
    type: index % 2 ? "youtube" : "web",
  }));
  const world = createSearchWorld({ documents });
  await search(world, { query: "bread" });

  const narrowed = await search(world, {
    query: "bread",
    contentTypes: ["youtube"],
  });

  expect(ids(narrowed)).toEqual(["doc-2", "doc-4"]);
  expect(narrowed.meta.hasMore).toBe(true);
  expect(world.retrievals()).toHaveLength(1);
});

test("a tag filter reads the scope of the ranked list only", async () => {
  const world = createSearchWorld({
    documents: testDocuments(4),
    services: {
      search: {
        executeSearchRpc: () =>
          Effect.succeed({
            content_ids: [contentIdOf("doc-3")],
            named_entity_content_ids: [],
          }),
      },
    },
  });
  await search(world, { query: "bread" });

  const narrowed = await search(world, { query: "bread", tag: "baking" });

  expect(ids(narrowed)).toEqual(["doc-3"]);
  expect(world.retrievals()).toHaveLength(1);
  const [scope] = world
    .inputs<{ payload: { p_search_params: Record<string, unknown> } }>(
      "search.executeSearchRpc",
    )
    .slice(-1);
  expect(scope.payload.p_search_params).toMatchObject({
    p_content_entity_ids: testDocuments(4).map(({ id }) => contentIdOf(id)),
    p_tag_ids: ["tag-baking"],
    p_ranking_config: { contentEntityIdsOnly: true },
  });
});

test("an unknown session is built again under the requested ID", async () => {
  const world = createSearchWorld({ documents: testDocuments(9) });

  const page = await search(world, {
    query: "bread",
    offset: 4,
    searchSessionId: "lost",
  });
  const next = await search(world, {
    query: "bread",
    offset: 6,
    searchSessionId: "lost",
  });

  expect(ids(page)).toEqual(["doc-5", "doc-6"]);
  expect(page.meta).toMatchObject({
    searchSessionId: "lost",
    searchSessionRebuilt: true,
    searchSessionReused: false,
  });
  expect(ids(next)).toEqual(["doc-7", "doc-8"]);
  expect(next.meta.searchSessionReused).toBe(true);
});

test("a failed rebuild reports the error and keeps no session", async () => {
  const world = createSearchWorld({
    workflow: {
      retrieve: async () => {
        throw new Error("retrieval is down");
      },
    },
  });
  const request = { query: "bread", offset: 2, searchSessionId: "lost" };

  await expect(search(world, request)).rejects.toThrow("retrieval is down");

  expect(world.reported).toMatchObject([{ context: "search:session-rebuild" }]);
  const retrievals = world.retrievals().length;
  await expect(search(world, request)).rejects.toThrow("retrieval is down");
  expect(world.retrievals().length).toBeGreaterThan(retrievals);
});

test("a large library gets its first page before the full list", async () => {
  const world = createSearchWorld({ documents: testDocuments(1_200) });
  const builds: Array<() => Promise<void>> = [];

  const first = await search(
    world,
    { query: "bread" },
    { onSearchSessionBuild: (build) => void builds.push(build) },
  );
  const limits = () =>
    world.retrievals().map(({ payload }) => payload.p_limit as number);

  expect(ids(first)).toEqual(["doc-1", "doc-2"]);
  expect(first.meta.hasMore).toBe(true);
  expect(limits()).toEqual([512]);

  for (const build of builds) await build();
  expect(limits()).toEqual([512, 1_000]);

  // The list ends at its candidate limit, so a page after it is a new search.
  const beyond = await search(world, {
    query: "bread",
    offset: 1_100,
    searchSessionId: first.meta.searchSessionId,
  });
  expect(ids(beyond)).toEqual(["doc-1101", "doc-1102"]);
});

test("a runtime without waitUntil still builds the full list", async () => {
  const world = createSearchWorld({ documents: testDocuments(1_200) });

  const first = await search(
    world,
    { query: "bread" },
    { onSearchSessionBuild: undefined },
  );
  const later = await search(world, {
    query: "bread",
    offset: 600,
    searchSessionId: first.meta.searchSessionId,
  });

  expect(ids(later)).toEqual(["doc-601", "doc-602"]);
  expect(later.meta.searchSessionReused).toBe(true);
});

test("a failed list build reports the error and the page stays", async () => {
  const documents = testDocuments(600);
  const base = createSearchWorld({ documents });
  const world = createSearchWorld({
    documents,
    workflow: {
      retrieve: async (input) => {
        if (Number(input.params.payload.p_limit) > 512) {
          throw new Error("the list is too large");
        }
        return base.searchWorkflow.retrieve(input);
      },
    },
  });

  const first = await search(world, { query: "bread" });

  expect(ids(first)).toEqual(["doc-1", "doc-2"]);
  expect(world.reported).toMatchObject([
    { context: "search:session-list-build" },
  ]);
});

test("a page without the membership ranking skips removed items", async () => {
  const documents = testDocuments(9).map((document, index) => ({
    ...document,
    saved: index !== 1 && index !== 3,
  }));
  const world = createSearchWorld({
    documents,
    workflow: { directQdrantUserScopeEnabled: true },
  });
  const input: SearchFlowInput = {
    query: "bread",
    searchMode: "lexical",
    scopeExpression: {
      type: "not",
      child: { type: "contentType", contentType: "annotation" },
    },
  };

  const first = await search(world, input);
  const second = await search(world, {
    ...input,
    offset: first.meta.nextOffset,
    searchSessionId: first.meta.searchSessionId,
  });

  expect(world.retrievals()[0].payload.p_ranking_config).toMatchObject({
    internalPageMembershipCheck: true,
  });
  expect(ids(first)).toEqual(["doc-1", "doc-3"]);
  expect(ids(second)).toEqual(["doc-5", "doc-6"]);
});

test("equal concurrent searches share one retrieval", async () => {
  const world = createSearchWorld({ documents: testDocuments(4) });

  const outputs = await Promise.all([
    search(world, { query: "bread" }),
    search(world, { query: "bread" }),
  ]);

  expect(outputs.map(ids)).toEqual([
    ["doc-1", "doc-2"],
    ["doc-1", "doc-2"],
  ]);
  expect(world.retrievals()).toHaveLength(1);
});

test("a stopped library listener makes each search a new one", async () => {
  const world = createSearchWorld({
    documents: testDocuments(5),
    listener: { configured: true, healthy: false },
  });

  const first = await search(world, { query: "bread" });
  await search(world, { query: "bread" });

  expect(first.meta.searchSessionId).toBeUndefined();
  expect(world.retrievals()).toHaveLength(2);
});
