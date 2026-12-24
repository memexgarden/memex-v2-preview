import { describe, expect, it } from "vitest";
import { DEFAULT_SEARCH_FILTERS } from "@app/common/features/search/utils/search-constants";
import type { SearchBackgroundRemoteInterface } from "./types";
import {
  NAMED_ENTITY_ID,
  NOTE_ID,
  TAG_ID,
  USER,
  chunkContext,
  compactTag,
  createSearchBackgroundHarness,
  first,
  fromEvents,
  note,
  resultsEvent,
  second,
} from "./test-search-background-module";

describe("search content", () => {
  it("collects the stream of an anonymous shared search into one answer", async () => {
    const early = chunkContext(first.id, first.type);
    const late = chunkContext(second.id, second.type);
    const { client, functionCalls } = await createSearchBackgroundHarness({
      user: null,
      stream: fromEvents([
        resultsEvent({
          results: [{ ...first, searchChunkMatches: [early] }, second],
        }),
        { type: "browse_tags", tags: [compactTag] },
        {
          type: "browse_references",
          referencedEntities: [note],
          referencesByResultId: {
            [first.id]: { contentEntityIds: [{ id: NOTE_ID }], tagIds: [] },
          } as never,
        },
        { type: "browse_detail_error", detail: "note_presence" },
        {
          type: "chunk_contexts",
          chunkMatchContextsByResultId: { [second.id]: [late, early] },
        },
        {
          type: "complete",
          meta: {
            offset: 0,
            limit: 20,
            returnedCount: 2,
            rerankApplied: true,
            usageMicrosCharged: 0,
          },
        },
      ]),
    });
    const answer = await client.search.searchContent({
      query: "apple",
      publicToken: "shared",
    });
    expect(functionCalls).toEqual([]);
    expect(answer.results.map((result) => result.id)).toEqual([
      first.id,
      second.id,
    ]);
    expect(answer.results[0].searchChunkContext).toBeUndefined();
    expect(answer.results[1]).toMatchObject({
      searchChunkContext: late,
      searchChunkMatches: [late, early],
    });
    expect(answer.chunkContextsByResultId).toEqual({
      [first.id]: early,
      [second.id]: late,
    });
    expect(answer.chunkMatchContextsByResultId).toEqual({
      [first.id]: [early],
      [second.id]: [late, early],
    });
    expect(answer.referencedTags?.map((tag) => tag.id)).toEqual([TAG_ID]);
    expect(answer.referencedEntities).toEqual([note]);
    expect(answer.referencesByResultId).toEqual({
      [first.id]: { contentEntityIds: [{ id: NOTE_ID }], tagIds: [] },
    });
    expect(answer.meta).toMatchObject({ rerankApplied: true });
  });

  it("prefers the given chunk context to the first match", async () => {
    const context = chunkContext(first.id, first.type);
    const match = chunkContext(second.id, second.type);
    const { client } = await createSearchBackgroundHarness({
      user: null,
      stream: fromEvents([
        resultsEvent(),
        {
          type: "chunk_contexts",
          chunkContextsByResultId: { [first.id]: context },
          chunkMatchContextsByResultId: { [first.id]: [match] },
        },
      ]),
    });
    const answer = await client.search.searchContent({
      query: "apple",
      publicToken: "shared",
    });
    expect(answer.chunkContextsByResultId).toEqual({ [first.id]: context });
    expect(answer.results[0]).toMatchObject({
      searchChunkContext: context,
      searchChunkMatches: [match],
    });
  });

  it("builds the page meta when the stream ends without it", async () => {
    const { client } = await createSearchBackgroundHarness({
      user: null,
      stream: fromEvents([resultsEvent()]),
    });
    const answer = await client.search.searchContent({
      query: "apple",
      publicToken: "shared",
      offset: 40,
      limit: 2,
    });
    expect(answer.meta).toMatchObject({
      offset: 40,
      limit: 2,
      returnedCount: 2,
    });
  });

  it.each(["tags", "references"] as const)(
    "fails when the stream could not load the %s",
    async (detail) => {
      const { client } = await createSearchBackgroundHarness({
        user: null,
        stream: fromEvents([
          resultsEvent(),
          { type: "browse_detail_error", detail },
        ]),
      });
      await expect(
        client.search.searchContent({ query: "apple", publicToken: "shared" }),
      ).rejects.toThrow(`Could not load library card details (${detail})`);
    },
  );

  it.each([
    { user: USER, params: { searchMode: "lexical" as const } },
    { user: null, params: { publicToken: "shared" } },
  ])(
    "stops the collected stream with the signal of the RPC caller ($params)",
    async ({ user, params }) => {
      const { client, streamCalls } = await createSearchBackgroundHarness({
        user,
        stream: fromEvents([resultsEvent()]),
      });
      const caller = new AbortController();
      await client
        .search({ signal: caller.signal })
        .searchContent({ query: "apple", ...params });
      caller.abort();
      expect(streamCalls[0].options.signal.aborted).toBe(true);
    },
  );

  it("asks the search function and gives its tags the signed-in owner", async () => {
    const { client, functionCalls, streamCalls } =
      await createSearchBackgroundHarness({
        functions: {
          search: {
            results: [first],
            referencedTags: [compactTag],
            meta: { offset: 5, limit: 10, returnedCount: 1 },
          },
        },
      });
    const params = {
      query: "apple",
      searchSessionId: "session",
      searchMode: "hybrid" as const,
      rewriteQuery: true,
      forceFullQueryProcessing: true,
      debugSearchRetrieval: true,
      enableRerank: true,
      rerankWindow: 30,
      includeFields: ["title"],
      excludeFields: ["description"],
      tag: "talks",
      tagMatchStrategy: "OR" as const,
      dateFrom: "2026-01-01",
      dateTo: "2026-02-01",
      tag_ids: [TAG_ID],
      contentTypes: ["youtube" as const],
      siteDomains: ["youtube.com"],
      contentEntityIds: [first.id],
      namedEntityIds: [NAMED_ENTITY_ID],
      viewIds: ["view"],
      includeUserLibrary: true,
      timeRange: { start: 1, end: 2 },
      dateBasis: "published" as const,
      sortBy: "date-asc" as const,
      offset: 5,
      limit: 10,
      relevanceThreshold: 3,
      includeNotes: true,
      includeChunkContext: true,
      twitterBotDashboardTid: "dashboard",
      demoSlug: "demo",
      publicToken: "shared",
    } as unknown as Parameters<
      SearchBackgroundRemoteInterface["searchContent"]
    >[0];
    const answer = await client.search.searchContent(params);
    expect(streamCalls).toEqual([]);
    expect(functionCalls).toHaveLength(1);
    const [input, callOptions] = functionCalls[0].args;
    expect(functionCalls[0].name).toBe("search");
    expect(input).toEqual({
      ...params,
      raw: true,
      enableExperimentalCoverageRanking: false,
    });
    expect(callOptions).toEqual({
      signal: expect.any(AbortSignal),
      skipJwtCheck: true,
    });
    expect(answer).toMatchObject({
      results: [{ id: first.id }],
      extraEntities: [],
      referencesByResultId: {},
      referencedEntities: [],
      referencedTags: [{ id: TAG_ID, user_id: USER.uid }],
      chunkContextsByResultId: {},
      chunkMatchContextsByResultId: {},
      meta: { offset: 5, limit: 10, returnedCount: 1 },
    });
  });

  it("searches again without reranking when the credits do not suffice", async () => {
    const { client, functionCalls } = await createSearchBackgroundHarness({
      functions: {
        search: (input: { enableRerank?: boolean }) =>
          input.enableRerank
            ? { error: "No credits", errorCode: "INSUFFICIENT_CREDITS" }
            : { results: [first] },
      },
    });
    const answer = await client.search.searchContent({
      query: "apple",
      enableRerank: true,
      rerankWindow: 30,
    });
    expect(answer.results.map((result) => result.id)).toEqual([first.id]);
    expect(functionCalls[1].args[0]).toMatchObject({
      query: "apple",
      enableRerank: false,
      rerankWindow: undefined,
    });
  });

  it("fails with the error of the search function", async () => {
    const { client, functionCalls } = await createSearchBackgroundHarness({
      functions: {
        search: { error: "No credits", errorCode: "INSUFFICIENT_CREDITS" },
      },
    });
    await expect(
      client.search.searchContent({ query: "apple" }),
    ).rejects.toThrow("No credits");
    expect(functionCalls).toHaveLength(1);
  });

  it("reads the page before the cursor, inside the chosen dates", async () => {
    const { client, functionCalls } = await createSearchBackgroundHarness({
      functions: { search: { results: [first] } },
    });
    const filters = {
      ...DEFAULT_SEARCH_FILTERS,
      timeRange: { start: 10, end: 50 },
    };
    await client.search.getLatestEntities({ filters, startAfterTime: 40 });
    await client.search.getLatestEntities({ filters, startAfterTime: 90 });
    expect(
      functionCalls.map(
        (call) => (call.args[0] as { timeRange: unknown }).timeRange,
      ),
    ).toEqual([
      { start: 10, end: 39 },
      { start: 10, end: 50 },
    ]);
    expect(filters.timeRange).toEqual({ start: 10, end: 50 });
  });
});
