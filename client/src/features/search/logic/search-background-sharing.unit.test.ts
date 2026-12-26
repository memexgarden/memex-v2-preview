import { describe, expect, it } from "vitest";
import {
  TAG_ID,
  USER,
  compactTag,
  createSearchBackgroundHarness,
  first,
  note,
} from "./test-search-background-module";

describe("shared links and views over RPC", () => {
  it.each([
    ["createSharedSearchScope", "create-shared-search-scope"],
    ["ensureSharedLibraryEntryLink", "ensure-shared-library-entry-link"],
    ["createSharedLibraryEntryInvite", "create-shared-library-entry-invite"],
    ["claimSharedResourceInvite", "claim-shared-resource-invite"],
    ["resolveSharedInvite", "resolve-shared-invite"],
    ["getSharedResource", "get-shared-resource"],
    ["getSharedSearchScope", "get-shared-search-scope"],
    [
      "listSharedSearchLinks",
      "list-shared-search-links",
      { signal: expect.any(AbortSignal) },
    ],
    [
      "listSharedLibraryEntryLinks",
      "list-shared-library-entry-links",
      { signal: expect.any(AbortSignal) },
    ],
    [
      "listSharedNoteSourcesForContent",
      "list-shared-note-sources-for-content",
      { signal: expect.any(AbortSignal) },
    ],
    [
      "listSharedResourceGrants",
      "list-shared-resource-grants",
      { signal: expect.any(AbortSignal) },
    ],
    [
      "listVisitedSharedSearchLinks",
      "list-visited-shared-search-links",
      { captureError: true, signal: expect.any(AbortSignal) },
    ],
    ["deleteSharedSearchLink", "delete-shared-search-link"],
    ["deleteSharedLibraryEntryLink", "delete-shared-library-entry-link"],
    ["deleteSharedResourceGrant", "delete-shared-resource-grant"],
    ["updateSharedSearchLinkMetadata", "update-shared-search-link-metadata"],
    [
      "updateSharedLibraryEntryLinkMetadata",
      "update-shared-library-entry-link-metadata",
    ],
    [
      "updateSharedLibraryEntryLinkPermission",
      "update-shared-library-entry-link-permission",
    ],
    ["deleteVisitedSharedSearchLink", "delete-visited-shared-search-link"],
    [
      "updateVisitedSharedSearchLinkAlias",
      "update-visited-shared-search-link-alias",
    ],
    [
      "getView",
      "get-view",
      { skipJwtCheck: true, signal: expect.any(AbortSignal) },
    ],
    ["joinView", "join-view"],
    ["shareView", "share-view"],
    ["deleteSharedViewLink", "delete-shared-view-link"],
  ] as const)(
    "sends %s to its function and gives the answer back",
    async (method, functionName, callOptions?: object) => {
      const answer = { answerOf: functionName };
      const { client, functionCalls } = await createSearchBackgroundHarness({
        functions: { [functionName]: answer },
      });
      const input = { inputOf: method };
      const call = client.search[method] as unknown as (
        params: unknown,
      ) => Promise<unknown>;
      expect(await call(input)).toEqual(answer);
      expect(functionCalls).toEqual([
        {
          name: functionName,
          args: callOptions ? [input, callOptions] : [input],
        },
      ]);
    },
  );

  it("gives the tags of a shared search the signed-in owner", async () => {
    const { client, functionCalls } = await createSearchBackgroundHarness({
      functions: {
        "execute-shared-search": {
          results: [first],
          referencedTags: [compactTag],
        },
      },
    });
    const input = { token: "shared" } as never;
    const answer = await client.search.executeSharedSearch(input);
    expect(functionCalls).toEqual([
      {
        name: "execute-shared-search",
        args: [input, { signal: expect.any(AbortSignal) }],
      },
    ]);
    expect(answer).toMatchObject({
      results: [{ id: first.id }],
      referencedTags: [{ id: TAG_ID, user_id: USER.uid }],
    });
  });

  it.each(["createView", "updateView", "deleteView"] as const)(
    "writes %s for the signed-in user and refuses it without one",
    async (method) => {
      const input = { id: "view" } as never;
      const signedIn = await createSearchBackgroundHarness({
        storage: { [`views.${method}`]: { success: true } },
      });
      expect(await signedIn.client.search[method](input)).toEqual({
        success: true,
      });
      expect(signedIn.storageCalls).toEqual([
        { name: `views.${method}`, args: [USER.uid, input] },
      ]);
      const signedOut = await createSearchBackgroundHarness({ user: null });
      await expect(signedOut.client.search[method](input)).rejects.toThrow(
        "User is not authenticated",
      );
      expect(signedOut.storageCalls).toEqual([]);
    },
  );

  it("preserves the database error at the view list receiver", async () => {
    const failure = new Error("list_library_resources");
    const { logic } = await createSearchBackgroundHarness({
      storage: { "views.listViews": () => Promise.reject(failure) },
    });
    await expect(logic.listViews({})).rejects.toBe(failure);
  });

  it("lists the views of the signed-in user and none without one", async () => {
    const list = { views: [{ id: "view" }], tagEntities: [] };
    const signedIn = await createSearchBackgroundHarness({
      storage: { "views.listViews": list },
    });
    expect(await signedIn.client.search.listViews({} as never)).toEqual(list);
    expect(signedIn.storageCalls).toEqual([
      { name: "views.listViews", args: [USER.uid] },
    ]);
    const signedOut = await createSearchBackgroundHarness({ user: null });
    expect(await signedOut.client.search.listViews({} as never)).toEqual({
      views: [],
      tagEntities: [],
    });
  });
});
