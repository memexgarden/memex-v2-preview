import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { runSharing, sharedResource } from "./test-sharing-logic";

const searchResource = {
  ...sharedResource,
  resource_type: "search_scope",
  metadata: {
    query: "books",
    tag_ids: ["tag-1"],
    includeNotes: true,
    limit: 5,
  },
};

describe("search a shared scope", () => {
  test("searches as the owner within the shared scope", async () => {
    expect(
      await runSharing(
        {
          userId: "guest",
          sharing: {
            getSharedResourceById: {
              ...searchResource,
              access_mode: "granted",
            },
            getActiveGrant: { role: "viewer" },
          },
          search: { results: [] },
        },
        (logic) =>
          logic.executeSharedSearch({
            sharedResourceId: "resource-1",
            refinement: { limit: 50, offset: 10, tag_ids: ["tag-1", "tag-2"] },
          } as never),
      ),
    ).toMatchInlineSnapshot(`
      {
        "calls": [
          "sharing.getSharedResourceById "resource-1"",
          "sharing.getActiveGrant {"sharedResourceId":"resource-1","granteeUserId":"guest"}",
          "search as owner {"query":"books","tag_ids":["tag-1","tag-2"],"tagMatchStrategy":"AND","limit":5,"offset":10,"includeNotes":{"personal":true,"excludePrivate":true},"raw":true}",
        ],
        "result": {
          "results": [],
        },
      }
    `);
  });

  test("passes a token to the public search and refuses other output", async () => {
    expect(
      await runSharing({ userId: null, search: { nope: true } }, (logic) =>
        logic.executeSharedSearch({ token: "token" } as never),
      ),
    ).toMatchInlineSnapshot(`
      {
        "calls": [
          "search as null {"publicToken":"token","raw":true}",
        ],
        "result": "Error: Shared search returned an unexpected response",
      }
    `);
  });

  test("refuses a refinement that widens the scope or a user without a grant", async () => {
    const sharing = {
      getSharedResourceById: { ...searchResource, access_mode: "granted" },
    };
    const input = {
      sharedResourceId: "resource-1",
      refinement: { tag_ids: ["x"] },
    };
    expect([
      (
        await runSharing({ sharing }, (logic) =>
          logic.executeSharedSearch(input as never),
        )
      ).result,
      (
        await runSharing({ userId: "guest", sharing }, (logic) =>
          logic.executeSharedSearch(input as never),
        )
      ).result,
    ]).toMatchInlineSnapshot(`
      [
        "Error: Refinement tags cannot remove shared required tags",
        "Error: Shared search access not granted",
      ]
    `);
  });

  test("keeps a refused refinement and an unexpected answer as typed failures", async () => {
    const sharing = { getSharedResourceById: searchResource };
    const failureOf = async (input: object) =>
      (
        await runSharing({ sharing, search: null }, (logic) =>
          // A defect does not flip, so its error would not be the result.
          Effect.flip(
            logic.executeSharedSearch({
              sharedResourceId: "resource-1",
              ...input,
            } as never),
          ),
        )
      ).result;
    expect(await failureOf({ refinement: { tag_ids: ["x"] } })).toEqual(
      new Error("Refinement tags cannot remove shared required tags"),
    );
    expect(await failureOf({})).toEqual(
      new Error("Shared search returned an unexpected response"),
    );
  });
});

describe("open a shared resource", () => {
  test("grants access to the holder of a public link and counts the visit", async () => {
    let grants = 0;
    expect(
      await runSharing(
        {
          userId: "guest",
          sharing: {
            getSharedResourceByPublicTokenHash: searchResource,
            getSharedResourceGrant: () =>
              grants++ === 0 ? null : { role: "viewer" },
            getOwnerTagEntitiesByIds: [{ id: "tag-1" }],
          },
        },
        (logic) => logic.getSharedResource({ token: "token" } as never),
      ),
    ).toMatchInlineSnapshot(`
      {
        "calls": [
          "sharing.getSharedResourceByPublicTokenHash "3c469e9d6c5875d37a43f353d4f88e61fcf812c66eee3457465a40b0da4153e0"",
          "sharing.getSharedResourceGrant {"sharedResourceId":"resource-1","granteeUserId":"guest"}",
          "sharing.createSharedResourceGrantIfMissing {"sharedResourceId":"resource-1","granteeUserId":"guest","role":"viewer"}",
          "sharing.getSharedResourceGrant {"sharedResourceId":"resource-1","granteeUserId":"guest"}",
          "sharing.recordSharedResourceVisit {"userId":"guest","sharedResourceId":"resource-1"}",
          "sharing.getSharedResourceByPublicTokenHash "3c469e9d6c5875d37a43f353d4f88e61fcf812c66eee3457465a40b0da4153e0"",
          "sharing.getSharedResourceGrant {"sharedResourceId":"resource-1","granteeUserId":"guest"}",
          "sharing.getOwnerTagEntitiesByIds {"ownerUserId":"owner","tagIds":["tag-1"]}",
        ],
        "result": {
          "accessMode": "public_link",
          "definition": {
            "includeNotes": true,
            "limit": 5,
            "query": "books",
            "tag_ids": [
              "tag-1",
            ],
          },
          "description": undefined,
          "ownerUserId": "owner",
          "resourceType": "search_scope",
          "sharedResourceId": "resource-1",
          "tagEntities": [
            {
              "id": "tag-1",
            },
          ],
          "title": "Title",
        },
      }
    `);
  });

  test("shows a chat thread without its tools, summaries and private notes", async () => {
    const thread = {
      id: "content-1",
      type: "chatThread",
      agent_state: { secret: true },
      messages: [
        {
          id: "m1",
          role: "user",
          content: {
            format: 2,
            parts: [{ type: "text", text: "Hi" }, { type: "tool-invocation" }],
            metadata: {
              memex: {
                visibility: "conversation",
                editor_content: "<p>Hi</p>",
                reference_content_entity_ids: ["video"],
                hidden: "internal",
              },
            },
          },
        },
      ],
    };
    const { calls, result } = await runSharing(
      {
        sharing: {
          getSharedResourceById: sharedResource,
          getShareableContentEntityById: {
            id: "content-1",
            content_type: "chatThread",
          },
          getUserLibraryEntryIdForContentId: "entry-1",
          getContentEntityReferenceContentIds: [
            "range",
            "summary",
            "content-1",
          ],
        },
        pageInteractions: {
          getDirectContentEntitiesByIds: (ids: string[]) =>
            ids[0] === "content-1"
              ? [thread]
              : ids[0] === "video"
                ? [{ id: "video", type: "youtube" }]
                : [
                    {
                      id: "range",
                      type: "selector",
                      selector_type: "media_range",
                      target_id: "video",
                    },
                    {
                      id: "summary",
                      type: "selector",
                      selector_type: "summary",
                      user_id: "owner",
                    },
                    { id: "content-1", type: "chatThread" },
                  ],
        },
      },
      (logic) =>
        logic.getSharedResource({ sharedResourceId: "resource-1" } as never),
    );
    expect(calls.filter((call) => call.startsWith("pages")))
      .toMatchInlineSnapshot(`
      [
        "pages.getDirectContentEntitiesByIds ["content-1"],{"user_id":"owner"}",
        "pages.getDirectContentEntitiesByIds ["range","summary","content-1"],{"user_id":"owner","includeHtml":false,"includeSelectors":true}",
        "pages.getDirectContentEntitiesByIds ["video"],{"user_id":"owner","includeHtml":false,"includeSelectors":true}",
      ]
    `);
    expect(result).toMatchInlineSnapshot(`
      {
        "accessMode": "public_link",
        "contentType": "chatThread",
        "description": undefined,
        "entities": [
          {
            "agent_state": {
              "revision": 0,
            },
            "id": "content-1",
            "messages": [
              {
                "content": {
                  "format": 2,
                  "metadata": {
                    "memex": {
                      "editor_content": "<p>Hi</p>",
                      "reference_content_entity_ids": [
                        "video",
                      ],
                      "visibility": "conversation",
                    },
                  },
                  "parts": [
                    {
                      "text": "Hi",
                      "type": "text",
                    },
                  ],
                },
                "id": "m1",
                "role": "user",
              },
            ],
            "type": "chatThread",
          },
          {
            "id": "range",
            "selector_type": "media_range",
            "target_id": "video",
            "type": "selector",
          },
          {
            "id": "video",
            "type": "youtube",
          },
        ],
        "ownerUserId": "owner",
        "resourceType": "library_entry",
        "sharedResourceId": "resource-1",
        "title": "Title",
      }
    `);
  });

  test("opens other library entries by their ID and rejects a missing one", async () => {
    const sharing = {
      getPublicSharedLibraryEntryResourceByLibraryEntryId: sharedResource,
      getShareableContentEntityById: { id: "content-1", content_type: "web" },
      getUserLibraryEntryIdForContentId: "entry-1",
    };
    const open = (entity: unknown) =>
      runSharing(
        {
          userId: null,
          sharing,
          pageInteractions: {
            getDirectContentEntitiesByIds: [],
            getContentEntitiesByIds: entity ? [entity] : [],
          },
        },
        (logic) =>
          logic.getSharedResource({ libraryEntryId: "entry-1" } as never),
      );
    expect([
      await open({ id: "content-1", type: "web" }),
      (await open(null)).result,
    ]).toMatchInlineSnapshot(`
      [
        {
          "calls": [
            "sharing.getPublicSharedLibraryEntryResourceByLibraryEntryId "entry-1"",
            "sharing.getPublicSharedLibraryEntryResourceByLibraryEntryId "entry-1"",
            "sharing.getShareableContentEntityById {"ownerUserId":"owner","contentEntityId":"content-1"}",
            "sharing.getUserLibraryEntryIdForContentId {"userId":"owner","contentEntityId":"content-1"}",
            "pages.getDirectContentEntitiesByIds ["content-1"],{"user_id":"owner"}",
            "pages.getContentEntitiesByIds ["content-1"],{"user_id":"owner"}",
          ],
          "result": {
            "accessMode": "public_link",
            "contentId": "content-1",
            "contentType": "web",
            "description": undefined,
            "libraryEntryId": "entry-1",
            "ownerLibraryEntryId": "entry-1",
            "ownerUserId": "owner",
            "resourceType": "library_entry",
            "sharedResourceId": "resource-1",
            "title": "Title",
          },
        },
        "Error: Shared library entry not found",
      ]
    `);
  });
});

describe("resolve an invite", () => {
  const resolve = (key: string, sharing: Record<string, unknown> = {}) =>
    runSharing({ userId: "guest", sharing }, (logic) =>
      logic.resolveSharedInvite({ key }),
    );

  test("promotes a viewer of a contributing view", async () => {
    expect(
      await resolve("token", {
        getSharedResourceByPublicTokenHash: {
          ...sharedResource,
          resource_type: "view",
          view_id: "view-1",
          access_mode: "public_link_contribute",
        },
        getSharedResourceGrant: { role: "viewer", revoked_at: null },
      }),
    ).toMatchInlineSnapshot(`
      {
        "calls": [
          "sharing.getSharedResourceByPublicTokenHash "3c469e9d6c5875d37a43f353d4f88e61fcf812c66eee3457465a40b0da4153e0"",
          "sharing.getSharedResourceGrant {"sharedResourceId":"resource-1","granteeUserId":"guest"}",
          "sharing.promoteActiveSharedResourceGrant {"sharedResourceId":"resource-1","granteeUserId":"guest"}",
          "sharing.getSharedResourceGrant {"sharedResourceId":"resource-1","granteeUserId":"guest"}",
        ],
        "result": {
          "accessMode": "public_link_contribute",
          "kind": "public_resource",
          "resourceType": "view",
          "sharedResourceId": "resource-1",
          "viewId": "view-1",
        },
      }
    `);
  });

  test("accepts an invitation ID and rejects an unknown key", async () => {
    const id = "0b6d3e0c-4a51-4f0e-9d3b-0a7f7f5a8f11";
    expect([
      (await resolve(id, { getActiveSharedResourceInviteById: { id } })).result,
      (await resolve("unknown")).result,
      (await resolve(" ")).result,
    ]).toMatchInlineSnapshot(`
      [
        {
          "inviteId": "0b6d3e0c-4a51-4f0e-9d3b-0a7f7f5a8f11",
          "kind": "shared_resource_invite",
        },
        "Error: Shared invite not found",
        "Error: Shared invite key is required",
      ]
    `);
  });
});

test("lists the note sources with their contributors", async () => {
  const granted = {
    ...sharedResource,
    id: "granted",
    owner_user_id: "friend",
    access_mode: "public_link_contribute",
  };
  const guest = { role: "viewer", created_at: "2026-02-01T00:00:00Z" };
  expect(
    await runSharing(
      {
        sharing: {
          listOwnedLibraryEntryResourcesForExternalId: [sharedResource],
          listGrantedLibraryEntryResourcesForExternalId: [
            { grant: guest, sharedResource: granted },
            { grant: guest, sharedResource },
          ],
          listOwnedViewResources: [],
          listGrantedViewResources: [],
          listActiveGrantsForResources: [
            {
              shared_resource_id: "granted",
              grantee_user_id: "other",
              role: "viewer",
            },
            {
              shared_resource_id: "resource-1",
              grantee_user_id: "reader",
              role: "viewer",
            },
            {
              shared_resource_id: "resource-1",
              grantee_user_id: "editor",
              role: "writer",
            },
          ],
        },
        user: {
          getPublicUserProfilesByIds: [{ userId: "owner", name: "Owner" }],
        },
      },
      (logic) =>
        logic.listSharedNoteSourcesForContent({
          contentId: "content-1",
          externalId: " external-1 ",
        }),
    ),
  ).toMatchInlineSnapshot(`
    {
      "calls": [
        "sharing.listGrantedLibraryEntryResourcesForExternalId {"granteeUserId":"owner","externalId":"external-1"}",
        "sharing.listOwnedLibraryEntryResourcesForExternalId {"ownerUserId":"owner","externalId":"external-1"}",
        "sharing.listOwnedViewResources {"ownerUserId":"owner"}",
        "sharing.listGrantedViewResources {"granteeUserId":"owner"}",
        "sharing.listActiveGrantsForResources ["resource-1","granted"]",
        "user.getPublicUserProfilesByIds ["owner","friend","other","editor"]",
      ],
      "result": {
        "sources": [
          {
            "accessMode": "public_link",
            "createdAt": "2026-01-01T00:00:00Z",
            "currentUserGrantCreatedAt": "2026-01-01T00:00:00Z",
            "currentUserRole": "writer",
            "description": null,
            "externalId": "external-1",
            "metadata": {},
            "ownerUserId": "owner",
            "participants": [
              {
                "name": "Owner",
                "profile": {
                  "name": "Owner",
                  "userId": "owner",
                },
                "role": "owner",
                "userId": "owner",
              },
              {
                "name": null,
                "profile": null,
                "role": "writer",
                "userId": "editor",
              },
            ],
            "resourceId": "content-1",
            "resourceType": "library_entry",
            "sharedResourceId": "resource-1",
            "title": "Title",
            "updatedAt": "2026-01-02T00:00:00Z",
            "viewId": null,
          },
          {
            "accessMode": "public_link_contribute",
            "createdAt": "2026-01-01T00:00:00Z",
            "currentUserGrantCreatedAt": "2026-02-01T00:00:00Z",
            "currentUserRole": "writer",
            "description": null,
            "externalId": "external-1",
            "metadata": {},
            "ownerUserId": "friend",
            "participants": [
              {
                "name": null,
                "profile": null,
                "role": "owner",
                "userId": "friend",
              },
              {
                "name": "Owner",
                "profile": {
                  "name": "Owner",
                  "userId": "owner",
                },
                "role": "writer",
                "userId": "owner",
              },
              {
                "name": null,
                "profile": null,
                "role": "writer",
                "userId": "other",
              },
            ],
            "resourceId": "content-1",
            "resourceType": "library_entry",
            "sharedResourceId": "granted",
            "title": "Title",
            "updatedAt": "2026-01-02T00:00:00Z",
            "viewId": null,
          },
        ],
      },
    }
  `);
});
