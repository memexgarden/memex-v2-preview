import { describe, expect, it } from "vitest";
import type { SearchStreamEvent } from "@app/common/features/cloud-functions/services/types";
import {
  TAG_ID,
  USER,
  collect,
  compactTag,
  createSearchBackgroundHarness,
  first,
  fromEvents,
  resultsEvent,
  second,
} from "./test-search-background-module";

describe("streamed search over RPC", () => {
  it("gives the stream request a signal that the caller of this RPC aborts", async () => {
    const { client, streamCalls } = await createSearchBackgroundHarness({
      stream: fromEvents([resultsEvent()]),
    });
    const caller = new AbortController();
    const otherCaller = new AbortController();
    const firstStream = client
      .search({ signal: caller.signal })
      .streamSearchContent({ query: "apple" });
    const otherStream = client
      .search({ signal: otherCaller.signal })
      .streamSearchContent({ query: "apple" });
    await firstStream.next();
    await otherStream.next();
    expect(streamCalls.map((call) => call.name)).toEqual([
      "stream-search",
      "stream-search",
    ]);
    caller.abort();
    expect(streamCalls[0].options.signal.aborted).toBe(true);
    expect(streamCalls[1].options.signal.aborted).toBe(false);
    await expect(firstStream.next()).rejects.toBe(caller.signal.reason);
    await collect(otherStream);
    expect(otherCaller.signal.aborted).toBe(false);
  });

  it("aborts the stream request when the module closes", async () => {
    const { client, logic, streamCalls } = await createSearchBackgroundHarness({
      stream: fromEvents([resultsEvent()]),
    });
    await collect(client.search.streamSearchContent({ query: "apple" }));
    await logic.cleanup();
    expect(streamCalls[0].options.signal.aborted).toBe(true);
  });

  it("sends no request when the caller aborts during the account lookup", async () => {
    const lookup = Promise.withResolvers<{ uid: string } | null>();
    const lookupStart = Promise.withResolvers<void>();
    let isInitialized = false;
    const { client, streamCalls, storageCalls } =
      await createSearchBackgroundHarness({
        getCurrentUser: () => {
          if (!isInitialized) {
            isInitialized = true;
            return Promise.resolve(USER);
          }
          lookupStart.resolve();
          return lookup.promise;
        },
      });
    const caller = new AbortController();
    const events = collect(
      client.search({ signal: caller.signal }).streamSearchContent({
        query: "apple",
        searchMode: "lexical",
      }),
    );
    await lookupStart.promise;
    caller.abort();
    lookup.resolve(USER);
    expect(await events).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve));
    expect(streamCalls).toEqual([]);
    expect(storageCalls).toEqual([]);
  });

  it("sends no request when the caller aborts during the tag lookup", async () => {
    const caller = new AbortController();
    const { client, streamCalls, storageCalls } =
      await createSearchBackgroundHarness({
        storage: {
          "pageInteractions.getTagIdsByName": () => {
            caller.abort();
            return [{ id: TAG_ID, name: "talks" }];
          },
        },
      });
    expect(
      await collect(
        client
          .search({ signal: caller.signal })
          .streamSearchContent({ query: "#talks" }),
      ),
    ).toEqual([]);
    expect(streamCalls).toEqual([]);
    expect(storageCalls.map((call) => call.name)).toEqual([
      "pageInteractions.getTagIdsByName",
    ]);
  });

  it("gives streamed tags the signed-in owner and passes other events through", async () => {
    const contexts: SearchStreamEvent = {
      type: "chunk_contexts",
      chunkContextsByResultId: {},
    };
    const { client } = await createSearchBackgroundHarness({
      stream: fromEvents([
        resultsEvent({ referencedTags: [compactTag] }),
        { type: "browse_tags", tags: [compactTag] },
        contexts,
      ]),
    });
    const [results, tags, passed] = await collect(
      client.search.streamSearchContent({ query: "apple" }),
    );
    expect(results).toMatchObject({
      type: "results",
      results: [{ id: first.id }, { id: second.id }],
      referencedTags: [{ id: TAG_ID, name: "talks", user_id: USER.uid }],
    });
    expect(tags).toMatchObject({
      type: "browse_tags",
      tags: [{ id: TAG_ID, user_id: USER.uid }],
    });
    expect(passed).toEqual(contexts);
  });

  it("asks the function without a session only for a demo library", async () => {
    const { client, streamCalls } = await createSearchBackgroundHarness({
      user: null,
    });
    await collect(
      client.search.streamSearchContent({ query: "apple", demoSlug: "demo" }),
    );
    await collect(client.search.streamSearchContent({ query: "apple" }));
    expect(streamCalls.map((call) => call.options.skipJwtCheck)).toEqual([
      true,
      false,
    ]);
  });

  it("sends the saved coverage ranking setting unless the request has its own", async () => {
    const { client, streamCalls } = await createSearchBackgroundHarness({
      user: null,
      coverageRanking: async () => true,
    });
    await collect(client.search.streamSearchContent({ query: "apple" }));
    await collect(
      client.search.streamSearchContent({
        query: "apple",
        enableExperimentalCoverageRanking: false,
      }),
    );
    expect(
      streamCalls.map((call) => call.input?.enableExperimentalCoverageRanking),
    ).toEqual([true, false]);
  });

  it.each([
    ["hybrid", "pageInteractions.hybridSearch"],
    ["lexical", "pageInteractions.lexicalSearch"],
  ] as const)(
    "reads a tag-only %s search directly from the database",
    async (searchMode, storageMethod) => {
      const { client, storageCalls, streamCalls } =
        await createSearchBackgroundHarness({
          storage: {
            "pageInteractions.getTagIdsByName": [{ id: TAG_ID, name: "talks" }],
            [storageMethod]: {
              results: [first],
              extraEntities: [],
              chunkMatches: [],
              nextLibraryBrowseCursor: "next",
            },
          },
        });
      const events = await collect(
        client.search.streamSearchContent({
          tag: "talks",
          publicToken: "shared",
          searchMode,
          includeNotes: true,
          libraryBrowseCursor: "cursor",
          limit: 10,
        }),
      );
      expect(streamCalls).toEqual([]);
      expect(storageCalls[0]).toEqual({
        name: "pageInteractions.getTagIdsByName",
        args: [USER.uid, ["talks"]],
      });
      expect(storageCalls).toHaveLength(2);
      expect(storageCalls[1]).toMatchObject({
        name: storageMethod,
        args: [
          { limit: 10, filters: { tag_ids: [TAG_ID] } },
          {
            user_id: USER.uid,
            includeExtraEntities: false,
            includeNotes: true,
            libraryBrowseCursor: "cursor",
          },
        ],
      });
      expect(events.map((event) => event.type)).toEqual([
        "results",
        "complete",
      ]);
      expect(events[0]).toMatchObject({
        results: [{ id: first.id }],
        meta: { returnedCount: 1, nextLibraryBrowseCursor: "next" },
      });
    },
  );
});
