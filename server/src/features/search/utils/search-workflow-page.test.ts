import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { SearchFlowInput } from "../logic/types";
import { compactSearchResultEntity } from "./search-result-entities";
import { hydrateRankedSearchPage } from "./hydrate-search-page";
import { runSearchFlow } from "./search-workflow";
import {
  contentIdOf,
  createSearchWorld,
  testDocuments,
} from "./test-search-world";

type WorldOptions = NonNullable<Parameters<typeof createSearchWorld>[0]>;
type FlowOptions = NonNullable<Parameters<typeof runSearchFlow>[2]>;
type Matches = {
  matches: Array<{ resultId: string; sourceContentEntityId: string }>;
};

const withContexts: SearchFlowInput = {
  query: "bread",
  limit: 2,
  includeChunkContext: true,
};
const contextsOf = ({ matches }: Matches, text: string) =>
  Object.fromEntries(
    matches.map(({ resultId, sourceContentEntityId }) => [
      resultId,
      [
        {
          matchedSourceContentId: sourceContentEntityId,
          chunks: [{ id: sourceContentEntityId, index: 0, type: "text", text }],
        },
      ],
    ]),
  );
const run = async (
  options: WorldOptions,
  input: SearchFlowInput,
  flowOptions?: FlowOptions,
) => {
  const world = createSearchWorld({ documents: testDocuments(4), ...options });
  const output = await runSearchFlow(input, world.deps(), flowOptions);
  return { world, output };
};
const textOf = (
  contexts: Record<string, unknown> | undefined,
  resultId: string,
) => JSON.stringify(contexts?.[resultId]);

beforeEach(() => {
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

test("a page has the matched chunks of its results", async () => {
  const { world, output } = await run({}, withContexts);

  const source = `${contentIdOf("doc-1")}-0`;
  expect(output.chunkMatchContextsByResultId).toMatchObject({
    "doc-1": [{ matchedSourceContentId: source }],
    "doc-2": [{ matchedSourceContentId: `${contentIdOf("doc-2")}-0` }],
  });
  expect(output.chunkContextsByResultId["doc-1"]).toEqual(
    output.chunkMatchContextsByResultId?.["doc-1"]?.[0],
  );
  const [request] = world.inputs<Matches & { neighborRadius: number }>(
    "pageInteractions.getSearchChunkMatchContexts",
  );
  expect(request.neighborRadius).toBe(0);
  expect(request.matches.map(({ resultId }) => resultId)).toEqual([
    "doc-1",
    "doc-2",
  ]);
});

test("a stream gets slow chunks after the page", async () => {
  let load: () => void = () => undefined;
  const loaded = new Promise<void>((resolve) => {
    load = resolve;
  });
  const deferred: Array<
    Parameters<NonNullable<FlowOptions["onDeferredChunkContexts"]>>[0]
  > = [];

  const { output } = await run(
    {
      storage: {
        pageInteractions: {
          getSearchChunkMatchContexts: async (input: Matches) => {
            await loaded;
            return contextsOf(input, "late text");
          },
        },
      },
    },
    withContexts,
    { onDeferredChunkContexts: (chunks) => void deferred.push(chunks) },
  );
  expect(output.results).toHaveLength(2);
  expect(output.chunkMatchContextsByResultId).toEqual({});
  load();

  const [chunks] = await Promise.all(deferred);
  expect(textOf(chunks.chunkMatchContextsByResultId, "doc-1")).toContain(
    "late text",
  );
  expect(textOf(chunks.chunkContextsByResultId, "doc-2")).toContain(
    "late text",
  );
});

test("a stream gets ready chunks with the page", async () => {
  const deferred = vi.fn();
  const base = createSearchWorld({ documents: testDocuments(4) });
  const { output } = await run(
    {
      storage: {
        search: {
          getRankedPageEntities: (...args: [string, string[], boolean]) =>
            base
              .deps()
              .storage.search.getRankedPageEntities(...args)
              .pipe(Effect.delay("5 millis")),
        },
      },
    },
    withContexts,
    { onDeferredChunkContexts: deferred },
  );

  expect(Object.keys(output.chunkMatchContextsByResultId ?? {})).toEqual([
    "doc-1",
    "doc-2",
  ]);
  expect(deferred).not.toHaveBeenCalled();
});

test.each([{ stream: false }, { stream: true }])(
  "a page stays without chunks when their load fails (stream: $stream)",
  async ({ stream }) => {
    const deferred: Array<Promise<unknown>> = [];
    const { world, output } = await run(
      {
        storage: {
          pageInteractions: {
            getSearchChunkMatchContexts: async () => {
              throw new Error("no chunks");
            },
          },
        },
      },
      withContexts,
      stream
        ? { onDeferredChunkContexts: (chunks) => void deferred.push(chunks) }
        : undefined,
    );
    await Promise.all(deferred);

    expect(output.results).toHaveLength(2);
    expect(output.chunkMatchContextsByResultId).toEqual({});
    expect(world.reported).toMatchObject([
      { context: "search:preload-chunk-contexts" },
    ]);
  },
);

test("a page joins the notes, the backlinks and the tags of its results", async () => {
  const result = contentIdOf("doc-1");
  const { world, output } = await run(
    {
      documents: [
        { id: "doc-1", entity: { backlink_count: 1, tag_ids: ["t2", "t1"] } },
        { id: "doc-2", entity: { backlink_count: 0 } },
      ],
      storage: {
        pageInteractions: {
          loadDirectSearchResultNoteReferences: async () => ({
            referencedEntities: [{ id: "note", type: "note" }],
            referencesByContentEntityId: {
              "doc-1": { contentEntityIds: [{ id: "note" }], tagIds: ["n"] },
            },
          }),
        },
        search: {
          getSocialBacklinks: async () => ({
            referencedEntities: [{ id: "backlink", type: "twitter" }],
            referencesByContentEntityId: {
              "doc-1": {
                contentEntityIds: [{ id: "backlink", type: "quote" }],
                tagIds: [],
              },
            },
          }),
        },
      },
    },
    { query: "bread", limit: 2, includeNotes: true },
  );

  expect(world.inputs("search.getSocialBacklinks")).toEqual([
    [expect.anything(), new Map([[result, "doc-1"]]), expect.anything()],
  ]);
  expect(output.referencedEntities.map(({ id }) => id)).toEqual([
    "backlink",
    "note",
  ]);
  expect(output.referencedTags.map(({ id }) => id)).toEqual(["t1", "t2"]);
  expect(output.referencesByResultId["doc-1"]).toEqual({
    contentEntityIds: [{ id: "note" }, { id: "backlink", type: "quote" }],
    tagIds: ["n"],
  });
  expect(output.results[0]).not.toHaveProperty("backlink_count");
});

test("a result that the library lookup misses loads directly", async () => {
  const { world, output } = await run(
    {
      documents: [{ id: "doc-1" }, { id: "doc-2" }],
      storage: { search: { getRankedPageEntities: () => Effect.succeed([]) } },
    },
    { query: "bread", limit: 2 },
  );

  expect(output.results.map(({ id }) => id)).toEqual(["doc-1", "doc-2"]);
  expect(
    world.inputs("pageInteractions.getDirectContentEntitiesByIds"),
  ).toMatchObject([
    [["doc-1", "doc-2"].map(contentIdOf), { includeTags: true }],
  ]);
});

test("a ranked result that cannot load is an error", async () => {
  await expect(
    run(
      {
        storage: {
          search: { getRankedPageEntities: () => Effect.succeed([]) },
          pageInteractions: { getDirectContentEntitiesByIds: async () => [] },
        },
      },
      { query: "bread", limit: 2 },
    ),
  ).rejects.toThrow("did not return every ranked candidate");
});

test("a membership-checked page never loads an item that is not saved", async () => {
  const world = createSearchWorld();
  const page = (resultContentIdsByResultId: Record<string, string>) =>
    hydrateRankedSearchPage({
      deps: world.deps(),
      userId: "user",
      resultIds: ["doc-1"],
      resultContentIdsByResultId,
      resultTypesByResultId: { "doc-1": "web" },
      retrievalMode: "hybrid",
      projection: {},
      searchParams: { filters: {} } as Parameters<
        typeof hydrateRankedSearchPage
      >[0]["searchParams"],
      chunkMatches: [],
      savedLibraryEntities: [],
    });

  await expect(page({ "doc-1": contentIdOf("doc-1") })).rejects.toThrow(
    "A membership-checked search page is missing a selected result",
  );
  await expect(page({})).rejects.toThrow(
    "Missing content ID for ranked search result doc-1",
  );
  expect(world.calls).toEqual([]);
});

test("the timings of a new and of a stored page tell their source", async () => {
  const world = createSearchWorld({ documents: testDocuments(4) });
  const timings: unknown[] = [];
  const options: FlowOptions = {
    onServerTimings: (timing) => void timings.push(timing),
  };

  await runSearchFlow({ query: "bread", limit: 2 }, world.deps(), options);
  await runSearchFlow({ query: "bread", limit: 2 }, world.deps(), options);

  expect(timings).toMatchObject([
    {
      sessionSource: "none",
      retrievalMs: expect.any(Number),
      hydrationMs: expect.any(Number),
    },
    { sessionSource: "memory", sessionMs: expect.any(Number) },
  ]);
});

test("a compact card has no long fields", () => {
  const entity = {
    id: "a",
    type: "twitter",
    title: "Card",
    html: "<p>",
    full_text: "long",
    media: [
      {
        type: "video",
        original_url: "https://a.test/1.mp4",
        transcript: "long",
        segments: [],
        description: "long",
      },
    ],
  } as unknown as ContentEntity;

  expect(compactSearchResultEntity(entity)).toEqual({
    id: "a",
    type: "twitter",
    title: "Card",
    media: [{ type: "video", original_url: "https://a.test/1.mp4" }],
  });
  expect(entity).toHaveProperty("html");
});
