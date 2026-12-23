import { describe, expect, test } from "vitest";
import { runSharing, sharedResource } from "./test-sharing-logic";

const content = {
  id: "content-1",
  content_type: "web",
  external_id: " external-1 ",
};

describe("share a search", () => {
  test("creates a public link with a normalized definition", async () => {
    expect(
      await runSharing(
        {
          sharing: {
            listOwnedPublicSharedResources: [{ metadata: { query: "other" } }],
            createSharedResource: (row: object) => ({ id: "new", ...row }),
          },
        },
        (logic) =>
          logic.createSharedSearchScope({
            accessMode: "public_link",
            title: " Books ",
            description: " ",
            definition: {
              query: " books ",
              tag_ids: ["a", " a", ""],
              limit: 500,
            },
          }),
      ),
    ).toMatchInlineSnapshot(`
      {
        "calls": [
          "sharing.listOwnedPublicSharedResources {"ownerUserId":"owner","resourceType":"search_scope"}",
          "sharing.createSharedResource {"owner_user_id":"owner","resource_type":"search_scope","access_mode":"public_link","title":"Books","description":null,"public_token":"AAAAAAAAAAAAAAAAAAAA","public_token_hash":"edfcaac579024f574adbcaa3c13e4fd2b7f1797826afe679f2144af2cb5c062d","metadata":{"query":"books","tag_ids":["a"],"limit":100}}",
        ],
        "result": {
          "accessMode": "public_link",
          "publicToken": "AAAAAAAAAAAAAAAAAAAA",
          "sharedResourceId": "new",
        },
      }
    `);
  });

  test("refuses a second public link for the same search", async () => {
    expect(
      await runSharing(
        {
          sharing: {
            listOwnedPublicSharedResources: [
              { metadata: { query: " books " } },
            ],
          },
        },
        (logic) =>
          logic.createSharedSearchScope({
            accessMode: "public_link",
            definition: { query: "books" },
          }),
      ),
    ).toMatchInlineSnapshot(`
      {
        "calls": [
          "sharing.listOwnedPublicSharedResources {"ownerUserId":"owner","resourceType":"search_scope"}",
        ],
        "result": "Error: A public link already exists for this search scope",
      }
    `);
  });

  test("removes the shared search when an invitation fails", async () => {
    expect(
      await runSharing(
        {
          sharing: {
            createSharedResource: { id: "new", access_mode: "granted" },
            createSharedResourceInvite: { id: "invite 1" },
          },
          sendInvite: () => {
            throw new Error("mail is down");
          },
        },
        (logic) =>
          logic.createSharedSearchScope({
            accessMode: "granted",
            granteeUserIds: ["guest", "guest"],
            granteeEmails: [" A@example.test", "a@example.test"],
            definition: {},
          }),
      ),
    ).toMatchInlineSnapshot(`
      {
        "calls": [
          "sharing.createSharedResource {"owner_user_id":"owner","resource_type":"search_scope","access_mode":"granted","title":null,"description":null,"public_token":null,"public_token_hash":null,"metadata":{}}",
          "sharing.createSharedResourceGrants [{"shared_resource_id":"new","grantee_user_id":"guest","role":"viewer"}]",
          "sharing.createSharedResourceInvite {"shared_resource_id":"new","invited_by_user_id":"owner","invited_email":"a@example.test","invited_email_normalized":"a@example.test"}",
          "invites.send {"db":"database","email":"a@example.test","emailRedirectTo":"https://memex.test/invite?key=invite%201"}",
          "sharing.deleteSharedResource "new"",
        ],
        "result": "Error: Failed to send share invite",
      }
    `);
  });
});

describe("share a library entry", () => {
  const share = {
    contentId: " content-1 ",
    accessMode: "public_link",
  } as const;

  test("returns the existing link", async () => {
    expect(
      await runSharing(
        {
          sharing: {
            getShareableContentEntityById: content,
            getUserLibraryEntryIdForContentId: "entry-1",
            getOwnedPublicSharedLibraryEntryResourceByContentId: sharedResource,
          },
        },
        (logic) => logic.ensureSharedLibraryEntryLink(share),
      ),
    ).toMatchInlineSnapshot(`
      {
        "calls": [
          "sharing.getShareableContentEntityById {"ownerUserId":"owner","contentEntityId":"content-1"}",
          "sharing.getShareableContentEntityById {"ownerUserId":"owner","contentEntityId":"content-1"}",
          "sharing.getUserLibraryEntryIdForContentId {"userId":"owner","contentEntityId":"content-1"}",
          "sharing.getOwnedPublicSharedLibraryEntryResourceByContentId {"ownerUserId":"owner","contentEntityId":"content-1"}",
        ],
        "result": {
          "accessMode": "public_link",
          "contentId": "content-1",
          "contentType": "web",
          "createdAt": "2026-01-01T00:00:00Z",
          "description": undefined,
          "libraryEntryId": "entry-1",
          "publicToken": "token",
          "sharedResourceId": "resource-1",
          "title": "Title",
        },
      }
    `);
  });

  test("saves unsaved content, then uses the link of a concurrent request", async () => {
    let reads = 0;
    let links = 0;
    expect(
      await runSharing(
        {
          sharing: {
            getShareableContentEntityById: () =>
              reads++ === 0 ? null : content,
            getUserLibraryEntryIdForContentId: "entry-1",
            getOwnedPublicSharedLibraryEntryResourceByContentId: () =>
              links++ === 0 ? null : sharedResource,
            createSharedResource: () => {
              throw Object.assign(new Error("exists"), { code: "23505" });
            },
          },
          save: { entity: { id: "content-1" } },
        },
        (logic) =>
          logic.ensureSharedLibraryEntryLink({
            ...share,
            unsavedContent: {
              entity: { type: "web", url: "https://example.test" },
              skipFetchHydration: true,
            } as never,
          }),
      ),
    ).toMatchInlineSnapshot(`
      {
        "calls": [
          "sharing.getShareableContentEntityById {"ownerUserId":"owner","contentEntityId":"content-1"}",
          "save as owner {"data":{"type":"web","url":"https://example.test","id":"content-1"},"skipFetchHydration":true}",
          "sharing.getShareableContentEntityById {"ownerUserId":"owner","contentEntityId":"content-1"}",
          "sharing.getUserLibraryEntryIdForContentId {"userId":"owner","contentEntityId":"content-1"}",
          "sharing.getOwnedPublicSharedLibraryEntryResourceByContentId {"ownerUserId":"owner","contentEntityId":"content-1"}",
          "sharing.createSharedResource {"owner_user_id":"owner","resource_type":"library_entry","resource_id":"content-1","external_id":"external-1","access_mode":"public_link","public_token":"AAAAAAAAAAAAAAAAAAAA","public_token_hash":"edfcaac579024f574adbcaa3c13e4fd2b7f1797826afe679f2144af2cb5c062d","metadata":{}}",
          "sharing.getOwnedPublicSharedLibraryEntryResourceByContentId {"ownerUserId":"owner","contentEntityId":"content-1"}",
        ],
        "result": {
          "accessMode": "public_link",
          "contentId": "content-1",
          "contentType": "web",
          "createdAt": "2026-01-01T00:00:00Z",
          "description": undefined,
          "libraryEntryId": "entry-1",
          "publicToken": "token",
          "sharedResourceId": "resource-1",
          "title": "Title",
        },
      }
    `);
  });

  test("reports other failures and missing content", async () => {
    const sharing = {
      getShareableContentEntityById: content,
      getUserLibraryEntryIdForContentId: "entry-1",
      createSharedResource: () => {
        throw new Error("database is down");
      },
    };
    const results = [
      await runSharing({ sharing }, (logic) =>
        logic.ensureSharedLibraryEntryLink(share),
      ),
      await runSharing(
        { sharing: { ...sharing, getUserLibraryEntryIdForContentId: null } },
        (logic) => logic.ensureSharedLibraryEntryLink(share),
      ),
      await runSharing({}, (logic) =>
        logic.ensureSharedLibraryEntryLink(share),
      ),
      await runSharing({ userId: null }, (logic) =>
        logic.ensureSharedLibraryEntryLink(share),
      ),
    ];
    expect(results.map(({ result }) => result)).toMatchInlineSnapshot(`
      [
        "Error: database is down",
        "Error: User library entry not found",
        "Error: Content entity not found",
        "Error: User not authenticated",
      ]
    `);
  });
});

describe("list library entry links", () => {
  const sharing = {
    getOwnedPublicSharedLibraryEntryResourceByContentId: sharedResource,
    getShareableContentEntityById: (params: { contentEntityId: string }) => ({
      id: params.contentEntityId,
      content_type: params.contentEntityId === "tweet" ? "twitter" : "web",
    }),
    getUserLibraryEntryIdForContentId: "entry-1",
    listOwnedPublicSharedResources: [
      sharedResource,
      { ...sharedResource, id: "tweet-link", resource_id: "tweet" },
      { ...sharedResource, id: "no-token", public_token: null },
      { ...sharedResource, id: "no-anchor", resource_id: null },
      { ...sharedResource, id: "granted", access_mode: "granted" },
    ],
  };

  test("lists the link of one content item", async () => {
    expect(
      await runSharing({ sharing }, (logic) =>
        logic.listSharedLibraryEntryLinks({ contentId: "content-1" }),
      ),
    ).toMatchInlineSnapshot(`
      {
        "calls": [
          "sharing.getOwnedPublicSharedLibraryEntryResourceByContentId {"ownerUserId":"owner","contentEntityId":"content-1"}",
          "sharing.getShareableContentEntityById {"ownerUserId":"owner","contentEntityId":"content-1"}",
          "sharing.getUserLibraryEntryIdForContentId {"userId":"owner","contentEntityId":"content-1"}",
        ],
        "result": {
          "links": [
            {
              "accessMode": "public_link",
              "contentId": "content-1",
              "contentType": "web",
              "createdAt": "2026-01-01T00:00:00Z",
              "description": undefined,
              "libraryEntryId": "entry-1",
              "publicToken": "token",
              "sharedResourceId": "resource-1",
              "title": "Title",
            },
          ],
        },
      }
    `);
  });

  test("filters all links by type and access", async () => {
    const { result } = await runSharing({ sharing }, (logic) =>
      logic.listSharedLibraryEntryLinks({
        contentType: "web",
        accessMode: "public_link",
      }),
    );
    expect(result).toMatchInlineSnapshot(`
      {
        "links": [
          {
            "accessMode": "public_link",
            "contentId": "content-1",
            "contentType": "web",
            "createdAt": "2026-01-01T00:00:00Z",
            "description": undefined,
            "libraryEntryId": "entry-1",
            "publicToken": "token",
            "sharedResourceId": "resource-1",
            "title": "Title",
          },
        ],
      }
    `);
  });
});

test("lists visited links by their first visit", async () => {
  const visit = {
    alias: null,
    first_viewed_at: "2026-01-01T00:00:00Z",
    last_viewed_at: "2026-01-05T00:00:00Z",
    view_count: 2,
  };
  const { result } = await runSharing(
    {
      sharing: {
        listSharedResourceVisitsForUser: [
          { ...visit, shared_resource_id: "b" },
          { ...visit, shared_resource_id: "a", alias: "Mine" },
          { ...visit, shared_resource_id: "web" },
          { ...visit, shared_resource_id: "revoked" },
          {
            ...visit,
            shared_resource_id: "newest",
            first_viewed_at: "2026-01-02T00:00:00Z",
          },
        ],
        listSharedResourcesByIds: [
          { ...sharedResource, id: "a", resource_type: "search_scope" },
          { ...sharedResource, id: "b", resource_type: "search_scope" },
          { ...sharedResource, id: "newest", resource_id: "thread" },
          { ...sharedResource, id: "web" },
          { ...sharedResource, id: "revoked", access_mode: "granted" },
        ],
        getShareableContentEntityById: (params: {
          contentEntityId: string;
        }) => ({
          id: params.contentEntityId,
          content_type:
            params.contentEntityId === "thread" ? "chatThread" : "web",
        }),
      },
    },
    (logic) => logic.listVisitedSharedSearchLinks({}),
  );
  expect(result).toMatchInlineSnapshot(`
    {
      "links": [
        {
          "alias": undefined,
          "contentId": "thread",
          "contentType": "chatThread",
          "description": undefined,
          "firstViewedAt": "2026-01-02T00:00:00Z",
          "lastViewedAt": "2026-01-05T00:00:00Z",
          "publicToken": "token",
          "resourceType": "library_entry",
          "sharedResourceId": "newest",
          "title": "Title",
          "viewCount": 2,
        },
        {
          "alias": "Mine",
          "definition": {
            "contentTypes": undefined,
            "excludeFields": undefined,
            "includeFields": undefined,
            "includeNotes": undefined,
            "limit": undefined,
            "query": undefined,
            "sortBy": undefined,
            "tagMatchStrategy": undefined,
            "tag_ids": undefined,
            "timeRange": undefined,
          },
          "description": undefined,
          "firstViewedAt": "2026-01-01T00:00:00Z",
          "lastViewedAt": "2026-01-05T00:00:00Z",
          "publicToken": "token",
          "resourceType": "search_scope",
          "sharedResourceId": "a",
          "title": "Title",
          "viewCount": 2,
        },
        {
          "alias": undefined,
          "definition": {
            "contentTypes": undefined,
            "excludeFields": undefined,
            "includeFields": undefined,
            "includeNotes": undefined,
            "limit": undefined,
            "query": undefined,
            "sortBy": undefined,
            "tagMatchStrategy": undefined,
            "tag_ids": undefined,
            "timeRange": undefined,
          },
          "description": undefined,
          "firstViewedAt": "2026-01-01T00:00:00Z",
          "lastViewedAt": "2026-01-05T00:00:00Z",
          "publicToken": "token",
          "resourceType": "search_scope",
          "sharedResourceId": "b",
          "title": "Title",
          "viewCount": 2,
        },
      ],
    }
  `);
});
