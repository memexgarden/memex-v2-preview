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

describe("visits", () => {
  const visit = { userId: "guest", sharedResourceId: "resource-1" };

  test("creates the first visit and counts a later one", async () => {
    expect(
      await run(
        [
          null,
          [{ id: "visit-1" }],
          { id: "visit-1", view_count: 4 },
          [{ id: "visit-1" }],
        ],
        async (storage) => {
          await runBoundaryEffect(storage.recordSharedResourceVisit(visit));
          await runBoundaryEffect(storage.recordSharedResourceVisit(visit));
        },
      ),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET shared_resource_visits?select=*&user_id=eq.guest&shared_resource_id=eq.resource-1",
          "POST shared_resource_visits?on_conflict=user_id,shared_resource_id&select=id | {"user_id":"guest","shared_resource_id":"resource-1","view_count":1} | resolution=ignore-duplicates, return=representation",
          "GET shared_resource_visits?select=*&user_id=eq.guest&shared_resource_id=eq.resource-1",
          "PATCH shared_resource_visits?id=eq.visit-1&view_count=eq.4&select=id | {"last_viewed_at":"2026-03-01T00:00:00.000Z","view_count":5} | return=representation",
        ],
        "result": undefined,
      }
    `);
  });

  test("lists, renames and deletes visits", async () => {
    expect(
      await run(
        [[{ id: "visit-1" }], [{ id: "visit-1" }], [], [{ id: "visit-1" }], []],
        async (storage) => [
          await runBoundaryEffect(
            storage.listSharedResourceVisitsForUser("guest"),
          ),
          await storage.updateSharedResourceVisitAlias({
            ...visit,
            alias: " Mine ",
          }),
          await storage.updateSharedResourceVisitAlias({
            ...visit,
            alias: " ",
          }),
          await storage.deleteSharedResourceVisit(visit),
          await storage.deleteSharedResourceVisit(visit),
        ],
      ),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET shared_resource_visits?select=*&user_id=eq.guest&order=last_viewed_at.desc",
          "PATCH shared_resource_visits?user_id=eq.guest&shared_resource_id=eq.resource-1&select=id | {"alias":"Mine"} | return=representation",
          "PATCH shared_resource_visits?user_id=eq.guest&shared_resource_id=eq.resource-1&select=id | {"alias":null} | return=representation",
          "DELETE shared_resource_visits?user_id=eq.guest&shared_resource_id=eq.resource-1&select=id | return=representation",
          "DELETE shared_resource_visits?user_id=eq.guest&shared_resource_id=eq.resource-1&select=id | return=representation",
        ],
        "result": [
          [
            {
              "id": "visit-1",
            },
          ],
          true,
          false,
          true,
          false,
        ],
      }
    `);
  });
});

describe("grants", () => {
  test("reads the active grants of one or more resources", async () => {
    expect(
      await run([[viewer], [writer], [viewer], [writer]], async (storage) => [
        await runBoundaryEffect(
          storage.listActiveGrantsForResource("resource-1"),
        ),
        await runBoundaryEffect(
          storage.listActiveWriterGrantsForResource("resource-1"),
        ),
        await runBoundaryEffect(
          storage.listActiveGrantsForResources([" a ", "a", "", "b"]),
        ),
        await storage.listActiveWriterGrantsForResources([" a ", "a", "b"]),
        await runBoundaryEffect(storage.listActiveGrantsForResources([" "])),
        await storage.listActiveWriterGrantsForResources([]),
      ]),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET shared_resource_grants?select=*&shared_resource_id=eq.resource-1&revoked_at=is.null&order=created_at.asc",
          "GET shared_resource_grants?select=*&shared_resource_id=eq.resource-1&role=eq.writer&revoked_at=is.null&order=created_at.asc",
          "GET shared_resource_grants?select=*&shared_resource_id=in.(a,b)&revoked_at=is.null&order=created_at.asc",
          "GET shared_resource_grants?select=*&shared_resource_id=in.(a,b)&role=eq.writer&revoked_at=is.null&order=created_at.asc",
        ],
        "result": [
          [
            {
              "created_at": "2026-01-01T00:00:00Z",
              "id": "grant-old",
              "role": "viewer",
            },
          ],
          [
            {
              "created_at": "2026-02-01T00:00:00Z",
              "id": "grant-new",
              "role": "writer",
            },
          ],
          [
            {
              "created_at": "2026-01-01T00:00:00Z",
              "id": "grant-old",
              "role": "viewer",
            },
          ],
          [
            {
              "created_at": "2026-02-01T00:00:00Z",
              "id": "grant-new",
              "role": "writer",
            },
          ],
          [],
          [],
        ],
      }
    `);
  });

  test("creates, promotes and revokes grants", async () => {
    const grant = { sharedResourceId: "resource-1", granteeUserId: "guest" };
    expect(
      await run(
        [null, null, viewer, null, resource, [{ id: "grant" }], resource],
        async (storage) => [
          await storage.createSharedResourceGrantIfAbsent({
            ...grant,
            role: "viewer",
          }),
          await runBoundaryEffect(
            storage.createSharedResourceGrantIfMissing({
              ...grant,
              role: "viewer",
            }),
          ),
          await storage.createSharedResourceGrant({ ...grant, role: "viewer" }),
          await runBoundaryEffect(
            storage.promoteActiveSharedResourceGrant(grant),
          ),
          await runBoundaryEffect(
            storage.revokeOwnedSharedResourceGrant({
              ...grant,
              ownerUserId: "owner",
            }),
          ),
          await runBoundaryEffect(
            storage.revokeOwnedSharedResourceGrant({
              ...grant,
              ownerUserId: "someone-else",
            }),
          ),
        ],
      ),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "POST shared_resource_grants?on_conflict=shared_resource_id,grantee_user_id | {"shared_resource_id":"resource-1","grantee_user_id":"guest","role":"viewer","revoked_at":null} | resolution=merge-duplicates",
          "POST shared_resource_grants?on_conflict=shared_resource_id,grantee_user_id | {"shared_resource_id":"resource-1","grantee_user_id":"guest","role":"viewer"} | resolution=ignore-duplicates",
          "POST shared_resource_grants?select=* | {"shared_resource_id":"resource-1","grantee_user_id":"guest","role":"viewer"} | return=representation",
          "PATCH shared_resource_grants?shared_resource_id=eq.resource-1&grantee_user_id=eq.guest&role=eq.viewer&revoked_at=is.null | {"role":"writer"}",
          "GET shared_resources?select=*&id=eq.resource-1",
          "PATCH shared_resource_grants?shared_resource_id=eq.resource-1&grantee_user_id=eq.guest&revoked_at=is.null&select=id | {"revoked_at":"2026-03-01T00:00:00.000Z"} | return=representation",
          "GET shared_resources?select=*&id=eq.resource-1",
        ],
        "result": [
          undefined,
          undefined,
          {
            "created_at": "2026-01-01T00:00:00Z",
            "id": "grant-old",
            "role": "viewer",
          },
          undefined,
          true,
          false,
        ],
      }
    `);
  });

  test("reads one grant, active or not", async () => {
    const grant = { sharedResourceId: "resource-1", granteeUserId: "guest" };
    expect(
      await run([viewer, null], async (storage) => [
        await runBoundaryEffect(storage.getActiveGrant(grant)),
        await runBoundaryEffect(storage.getSharedResourceGrant(grant)),
      ]),
    ).toMatchInlineSnapshot(`
      {
        "requests": [
          "GET shared_resource_grants?select=*&shared_resource_id=eq.resource-1&grantee_user_id=eq.guest&revoked_at=is.null",
          "GET shared_resource_grants?select=*&shared_resource_id=eq.resource-1&grantee_user_id=eq.guest",
        ],
        "result": [
          {
            "created_at": "2026-01-01T00:00:00Z",
            "id": "grant-old",
            "role": "viewer",
          },
          null,
        ],
      }
    `);
  });
});
