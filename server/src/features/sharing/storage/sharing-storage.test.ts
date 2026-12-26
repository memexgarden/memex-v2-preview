import { Effect } from "effect";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SharingStorage } from "./sharing-storage";
import { createScriptedDatabase } from "./test-sharing-database";

const resource = {
  id: "resource-1",
  owner_user_id: "owner",
  resource_type: "library_entry",
  resource_id: "content-1",
  access_mode: "granted",
};
const viewer = {
  id: "grant-old",
  role: "viewer",
  created_at: "2026-01-01T00:00:00Z",
};
const writer = {
  id: "grant-new",
  role: "writer",
  created_at: "2026-02-01T00:00:00Z",
};

async function run<T>(
  replies: unknown[],
  operation: (storage: SharingStorage) => Promise<T>,
): Promise<{ requests: string[]; result: T }> {
  const { db, requests } = createScriptedDatabase(replies);
  const result = await operation(new SharingStorage({ db }));
  return { requests, result };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-01T00:00:00Z") });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("shared resource lists", () => {
  test("lists the granted library entries of a content item without the joined row", async () => {
    expect(
      await run(
        [
          [
            { ...writer, shared_resources: resource },
            { ...viewer, shared_resources: [] },
            { ...viewer, shared_resources: [resource] },
          ],
        ],
        (storage) =>
          runBoundaryEffect(
            storage.listGrantedLibraryEntryResourcesForContent({
              granteeUserId: "guest",
              contentId: "content-1",
            }),
          ),
      ),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET shared_resource_grants?select=*,shared_resources!inner(*)&grantee_user_id=eq.guest&revoked_at=is.null&shared_resources.resource_type=eq.library_entry&shared_resources.resource_id=eq.content-1&order=created_at.desc",
        ],
        "result": [
          {
            "grant": {
              "created_at": "2026-02-01T00:00:00Z",
              "id": "grant-new",
              "role": "writer",
            },
            "sharedResource": {
              "access_mode": "granted",
              "id": "resource-1",
              "owner_user_id": "owner",
              "resource_id": "content-1",
              "resource_type": "library_entry",
            },
          },
          {
            "grant": {
              "created_at": "2026-01-01T00:00:00Z",
              "id": "grant-old",
              "role": "viewer",
            },
            "sharedResource": {
              "access_mode": "granted",
              "id": "resource-1",
              "owner_user_id": "owner",
              "resource_id": "content-1",
              "resource_type": "library_entry",
            },
          },
        ],
      }
    `);
  });

  test("lists granted resources of an external ID by the newest grant", async () => {
    expect(
      await run(
        [
          [
            { ...resource, id: "old", shared_resource_grants: [viewer] },
            { ...resource, id: "none", shared_resource_grants: [] },
            { ...resource, id: "new", shared_resource_grants: writer },
          ],
        ],
        (storage) =>
          runBoundaryEffect(
            storage.listGrantedLibraryEntryResourcesForExternalId({
              granteeUserId: "guest",
              externalId: "external-1",
              contentTypes: ["web"],
            }),
          ),
      ),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET shared_resources?select=*,content_entities!inner(),shared_resource_grants!inner(*)&resource_type=eq.library_entry&external_id=eq.external-1&content_entities.type=in.(web)&shared_resource_grants.grantee_user_id=eq.guest&shared_resource_grants.revoked_at=is.null&shared_resource_grants.role=in.(viewer,writer)",
        ],
        "result": [
          {
            "grant": {
              "created_at": "2026-02-01T00:00:00Z",
              "id": "grant-new",
              "role": "writer",
            },
            "sharedResource": {
              "access_mode": "granted",
              "id": "new",
              "owner_user_id": "owner",
              "resource_id": "content-1",
              "resource_type": "library_entry",
            },
          },
          {
            "grant": {
              "created_at": "2026-01-01T00:00:00Z",
              "id": "grant-old",
              "role": "viewer",
            },
            "sharedResource": {
              "access_mode": "granted",
              "id": "old",
              "owner_user_id": "owner",
              "resource_id": "content-1",
              "resource_type": "library_entry",
            },
          },
        ],
      }
    `);
  });

  test("lists granted views by the newest grant", async () => {
    expect(
      await run(
        [
          [
            { id: "old-view", shared_resource_grants: [viewer] },
            { id: "new-view", shared_resource_grants: writer },
          ],
        ],
        (storage) =>
          runBoundaryEffect(
            storage.listGrantedViewResources({ granteeUserId: "guest" }),
          ),
      ),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET shared_resources?select=*,shared_resource_grants!inner(*)&resource_type=eq.view&shared_resource_grants.grantee_user_id=eq.guest&shared_resource_grants.revoked_at=is.null&shared_resource_grants.role=in.(viewer,writer)",
        ],
        "result": [
          {
            "grant": {
              "created_at": "2026-02-01T00:00:00Z",
              "id": "grant-new",
              "role": "writer",
            },
            "sharedResource": {
              "id": "new-view",
            },
          },
          {
            "grant": {
              "created_at": "2026-01-01T00:00:00Z",
              "id": "grant-old",
              "role": "viewer",
            },
            "sharedResource": {
              "id": "old-view",
            },
          },
        ],
      }
    `);
  });

  test("lists owned resources by content, external ID and view", async () => {
    expect(
      await run([[resource], null, [resource]], async (storage) => [
        await runBoundaryEffect(
          storage.listOwnedLibraryEntryResourcesForContent({
            ownerUserId: "owner",
            contentId: "content-1",
          }),
        ),
        await runBoundaryEffect(
          storage.listOwnedLibraryEntryResourcesForExternalId({
            ownerUserId: "owner",
            externalId: "external-1",
            contentTypes: ["web"],
          }),
        ),
        await runBoundaryEffect(
          storage.listOwnedViewResources({ ownerUserId: "owner" }),
        ),
      ]),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET shared_resources?select=*&owner_user_id=eq.owner&resource_type=eq.library_entry&resource_id=eq.content-1&order=created_at.desc",
          "GET shared_resources?select=*,content_entities!inner()&owner_user_id=eq.owner&resource_type=eq.library_entry&external_id=eq.external-1&content_entities.type=in.(web)&order=created_at.desc",
          "GET shared_resources?select=*&owner_user_id=eq.owner&resource_type=eq.view&order=created_at.desc",
        ],
        "result": [
          [
            {
              "access_mode": "granted",
              "id": "resource-1",
              "owner_user_id": "owner",
              "resource_id": "content-1",
              "resource_type": "library_entry",
            },
          ],
          [],
          [
            {
              "access_mode": "granted",
              "id": "resource-1",
              "owner_user_id": "owner",
              "resource_id": "content-1",
              "resource_type": "library_entry",
            },
          ],
        ],
      }
    `);
  });

  test("returns the grant of a library entry only for an allowed role", async () => {
    const row = { ...viewer, shared_resources: [resource] };
    const params = {
      sharedResourceId: "resource-1",
      granteeUserId: "guest",
      contentId: "content-1",
    };
    expect(
      await run(
        [row, row, { ...viewer, shared_resources: [] }, null],
        async (storage) => [
          await storage.getActiveGrantForLibraryEntryResource(params),
          await storage.getActiveGrantForLibraryEntryResource({
            ...params,
            roles: ["writer"],
          }),
          await storage.getActiveGrantForLibraryEntryResource(params),
          await storage.getActiveGrantForLibraryEntryResource(params),
        ],
      ),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET shared_resource_grants?select=*,shared_resources!inner(*)&shared_resource_id=eq.resource-1&grantee_user_id=eq.guest&revoked_at=is.null&shared_resources.resource_type=eq.library_entry&shared_resources.resource_id=eq.content-1",
          "GET shared_resource_grants?select=*,shared_resources!inner(*)&shared_resource_id=eq.resource-1&grantee_user_id=eq.guest&revoked_at=is.null&shared_resources.resource_type=eq.library_entry&shared_resources.resource_id=eq.content-1",
          "GET shared_resource_grants?select=*,shared_resources!inner(*)&shared_resource_id=eq.resource-1&grantee_user_id=eq.guest&revoked_at=is.null&shared_resources.resource_type=eq.library_entry&shared_resources.resource_id=eq.content-1",
          "GET shared_resource_grants?select=*,shared_resources!inner(*)&shared_resource_id=eq.resource-1&grantee_user_id=eq.guest&revoked_at=is.null&shared_resources.resource_type=eq.library_entry&shared_resources.resource_id=eq.content-1",
        ],
        "result": [
          {
            "grant": {
              "created_at": "2026-01-01T00:00:00Z",
              "id": "grant-old",
              "role": "viewer",
            },
            "sharedResource": {
              "access_mode": "granted",
              "id": "resource-1",
              "owner_user_id": "owner",
              "resource_id": "content-1",
              "resource_type": "library_entry",
            },
          },
          null,
          null,
          null,
        ],
      }
    `);
  });
});

describe("shared content", () => {
  test("shares only public content and the owner's own content", async () => {
    const row = { id: "content-1", type: "web", external_id: "external-1" };
    const params = { ownerUserId: "owner", contentEntityId: "content-1" };
    expect(
      await run(
        [
          { ...row, user_id: null },
          { ...row, user_id: "owner", external_id: null },
          { ...row, user_id: "someone-else" },
          null,
        ],
        async (storage) => [
          await runBoundaryEffect(
            storage.getShareableContentEntityById(params),
          ),
          await runBoundaryEffect(
            storage.getShareableContentEntityById(params),
          ),
          await runBoundaryEffect(
            storage.getShareableContentEntityById(params),
          ),
          await runBoundaryEffect(
            storage.getShareableContentEntityById(params),
          ),
        ],
      ),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET content_entities?select=id,type,external_id,user_id&id=eq.content-1",
          "GET content_entities?select=id,type,external_id,user_id&id=eq.content-1",
          "GET content_entities?select=id,type,external_id,user_id&id=eq.content-1",
          "GET content_entities?select=id,type,external_id,user_id&id=eq.content-1",
        ],
        "result": [
          {
            "content_type": "web",
            "external_id": "external-1",
            "id": "content-1",
          },
          {
            "content_type": "web",
            "external_id": null,
            "id": "content-1",
          },
          null,
          null,
        ],
      }
    `);
  });

  test("reads the type, the external ID and the library entry of a content item", async () => {
    expect(
      await run(
        [
          { type: "web", external_id: " external-1 " },
          { type: "web", external_id: " " },
          { id: "entry" },
        ],
        async (storage) => [
          await runBoundaryEffect(
            storage.getContentEntityIdentity("content-1"),
          ),
          await runBoundaryEffect(
            storage.getContentEntityIdentity("content-1"),
          ),
          await runBoundaryEffect(
            storage.getUserLibraryEntryIdForContentId({
              userId: "owner",
              contentEntityId: "content-1",
            }),
          ),
        ],
      ),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET content_entities?select=type,external_id&id=eq.content-1",
          "GET content_entities?select=type,external_id&id=eq.content-1",
          "GET user_content_entities?select=id&user_id=eq.owner&content_id=eq.content-1",
        ],
        "result": [
          {
            "externalId": "external-1",
            "type": "web",
          },
          {
            "externalId": null,
            "type": "web",
          },
          "entry",
        ],
      }
    `);
  });

  test("hides private annotations and other content types", async () => {
    const annotation = {
      id: "note",
      type: "annotation",
      user_id: "owner",
      metadata: {},
    };
    expect(
      await run(
        [
          annotation,
          { ...annotation, metadata: { private: true } },
          { ...annotation, type: "web" },
          { ...annotation, user_id: null },
        ],
        async (storage) => [
          await runBoundaryEffect(storage.getPublicAnnotationById("note")),
          await runBoundaryEffect(storage.getPublicAnnotationById("note")),
          await runBoundaryEffect(storage.getPublicAnnotationById("note")),
          await runBoundaryEffect(storage.getPublicAnnotationById("note")),
        ],
      ),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET content_entities?select=id,type,user_id,metadata&id=eq.note",
          "GET content_entities?select=id,type,user_id,metadata&id=eq.note",
          "GET content_entities?select=id,type,user_id,metadata&id=eq.note",
          "GET content_entities?select=id,type,user_id,metadata&id=eq.note",
        ],
        "result": [
          {
            "content_type": "annotation",
            "id": "note",
            "owner_user_id": "owner",
          },
          null,
          null,
          null,
        ],
      }
    `);
  });

  test("leaves private annotations out of the references", async () => {
    expect(
      await run(
        [
          [
            { target_id: "a" },
            { target_id: "secret" },
            { target_id: "a" },
            { target_id: "" },
          ],
          [{ id: "secret" }],
          [],
        ],
        async (storage) => [
          await runBoundaryEffect(
            storage.getContentEntityReferenceContentIds({
              contentEntityId: "thread",
            }),
          ),
          await runBoundaryEffect(
            storage.getContentEntityReferenceContentIds({
              contentEntityId: "thread",
            }),
          ),
        ],
      ),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET content_entities_relationships?select=target_id&source_id=eq.thread",
          "GET content_entities?select=id&id=in.(a,secret)&type=eq.annotation&metadata->>private=eq.true",
          "GET content_entities_relationships?select=target_id&source_id=eq.thread",
        ],
        "result": [
          [
            "a",
          ],
          [],
        ],
      }
    `);
  });

  test("maps the owner's tags", async () => {
    const tag = {
      name: "Books",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-02T00:00:00Z",
      special_type: null,
      hidden: false,
    };
    expect(
      await run([[{ ...tag, id: "tag-1" }]], async (storage) => [
        await Effect.runPromise(
          storage.getOwnerTagEntitiesByIds({
            ownerUserId: "owner",
            tagIds: ["tag-1"],
          }),
        ),
        await Effect.runPromise(
          storage.getOwnerTagEntitiesByIds({
            ownerUserId: "owner",
            tagIds: [],
          }),
        ),
      ]),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET user_tags?select=*&user_id=eq.owner&id=in.(tag-1)",
        ],
        "result": [
          [
            {
              "created_at": 1767225600000,
              "hidden": false,
              "id": "tag-1",
              "name": "Books",
              "special_type": undefined,
              "updated_at": 1767312000000,
            },
          ],
          [],
        ],
      }
    `);
  });
});

test.each<[string, (storage: SharingStorage) => Promise<unknown>]>([
  [
    "granted resources",
    (s) =>
      runBoundaryEffect(s.listGrantedViewResources({ granteeUserId: "guest" })),
  ],
  [
    "references",
    (s) =>
      runBoundaryEffect(
        s.getContentEntityReferenceContentIds({ contentEntityId: "x" }),
      ),
  ],
  [
    "visits",
    (s) => runBoundaryEffect(s.listSharedResourceVisitsForUser("guest")),
  ],
  [
    "grants",
    (s) => runBoundaryEffect(s.listActiveGrantsForResource("resource-1")),
  ],
])("fails when the database refuses to read the %s", async (_name, read) => {
  await expect(run([new Error("no access")], read)).rejects.toMatchObject({
    message: "no access",
  });
});
