import { expect, it, onTestFinished } from "vitest";
import { hashSecretToken } from "@app/common/features/core/utils/secret-token";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createTestBackend } from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import { createTestBackendServices } from "../../core/tests/test-services";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import { SharingLogic } from "../logic/sharing-logic";
import { SharingStorage } from "../storage/sharing-storage";
import {
  getSharedResource,
  getSharedResourceOptions,
} from "./get-shared-resource";
import {
  listSharedLibraryEntryLinks,
  listSharedLibraryEntryLinksOptions,
} from "./list-shared-library-entry-links";
import {
  listSharedNoteSourcesForContent,
  listSharedNoteSourcesForContentOptions,
} from "./list-shared-note-sources-for-content";
import {
  listSharedResourceGrants,
  listSharedResourceGrantsOptions,
} from "./list-shared-resource-grants";
import {
  listSharedSearchLinks,
  listSharedSearchLinksOptions,
} from "./list-shared-search-links";
import {
  listVisitedSharedSearchLinks,
  listVisitedSharedSearchLinksOptions,
} from "./list-visited-shared-search-links";

/** A saved page that its owner shares with a guest, who opened the link. */
async function createShare() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const owner = await backend.createUser();
  const guest = await backend.createUser();
  const services = createTestBackendServices({ db: backend.serviceClient });
  const contentId = crypto.randomUUID();
  const sharedResourceId = crypto.randomUUID();
  const token = crypto.randomUUID();
  const rows = [
    backend.serviceClient.from("content_entities").insert({
      id: contentId,
      type: "chatThread",
      user_id: owner.id,
      external_id: contentId,
      metadata: {},
    }),
    backend.serviceClient
      .from("user_content_entities")
      .insert({ user_id: owner.id, content_id: contentId }),
    backend.serviceClient.from("shared_resources").insert({
      id: sharedResourceId,
      owner_user_id: owner.id,
      resource_type: "library_entry",
      resource_id: contentId,
      external_id: contentId,
      access_mode: "public_link",
      public_token: token,
      public_token_hash: await hashSecretToken(services.crypto, token),
      metadata: {},
    }),
  ];
  for (const row of rows) {
    const { error } = await row;
    if (error) throw error;
  }

  const open = (userId: string) =>
    createCaller({
      backend,
      userId,
      buildDeps: (db) => ({
        services,
        storage: {
          sharing: new SharingStorage({ db }),
          user: new UsersStorage({ storage: db }),
          pageInteractions: {},
        },
        sharingWorkflow: {
          createLogic: async (context: FunctionHandlerDeps) =>
            new SharingLogic(context),
        },
      }),
    });

  return { backend, owner, guest, contentId, sharedResourceId, token, open };
}

type Share = Awaited<ReturnType<typeof createShare>>;
type Caller = ReturnType<Share["open"]>;

const reads: {
  name: string;
  reader: "owner" | "guest";
  run: (caller: Caller, share: Share) => Promise<unknown>;
  expected: (share: Share) => object;
}[] = [
  {
    name: "links of the library",
    reader: "owner",
    run: ({ call }) =>
      call(listSharedLibraryEntryLinks, {}, listSharedLibraryEntryLinksOptions),
    expected: ({ sharedResourceId, contentId, token }) => ({
      links: [{ sharedResourceId, contentId, publicToken: token }],
    }),
  },
  {
    name: "note sources of a page",
    reader: "guest",
    run: ({ call }, { contentId }) =>
      call(
        listSharedNoteSourcesForContent,
        { contentId },
        listSharedNoteSourcesForContentOptions,
      ),
    expected: ({ sharedResourceId, owner, guest }) => ({
      sources: [
        {
          sharedResourceId,
          ownerUserId: owner.id,
          currentUserRole: "viewer",
          participants: [
            { userId: owner.id, role: "owner" },
            { userId: guest.id, role: "viewer" },
          ],
        },
      ],
    }),
  },
  {
    name: "people with access",
    reader: "owner",
    run: ({ call }, { sharedResourceId }) =>
      call(
        listSharedResourceGrants,
        { sharedResourceId },
        listSharedResourceGrantsOptions,
      ),
    expected: ({ guest }) => ({
      grants: [{ userId: guest.id, role: "viewer" }],
    }),
  },
  {
    name: "visited links",
    reader: "guest",
    run: ({ call }) =>
      call(
        listVisitedSharedSearchLinks,
        {},
        listVisitedSharedSearchLinksOptions,
      ),
    expected: ({ sharedResourceId, contentId, token }) => ({
      links: [
        { sharedResourceId, contentId, publicToken: token, viewCount: 1 },
      ],
    }),
  },
];

async function openLinkAsGuest(share: Share) {
  const grant = await share.backend.serviceClient
    .from("shared_resource_grants")
    .insert({
      shared_resource_id: share.sharedResourceId,
      grantee_user_id: share.guest.id,
      role: "viewer",
    });
  if (grant.error) throw grant.error;
  const sharing = new SharingStorage({ db: share.backend.serviceClient });
  await runBoundaryEffect(
    sharing.recordSharedResourceVisit({
      userId: share.guest.id,
      sharedResourceId: share.sharedResourceId,
    }),
  );
}

it.each(reads)(
  "stops the list of $name when the caller leaves, and answers a caller that stays",
  async ({ reader, run, expected }) => {
    const share = await createShare();
    await openLinkAsGuest(share);
    const userId = share[reader].id;

    const leaving = share.open(userId);
    const left = await leaving.leaveDuringFirstAnswer(() =>
      run(leaving, share),
    );
    expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
    expect(left.querySignal.aborted).toBe(true);
    left.release();

    // A complete run takes longer than the rest of the released one.
    const staying = share.open(userId);
    expect(await run(staying, share)).toMatchObject(expected(share));
    expect(staying.queries.length).toBeGreaterThan(1);
    expect(leaving.queries).toHaveLength(1);
  },
);

it("aborts the only query of the shared search list", async () => {
  const share = await createShare();
  const leaving = share.open(share.owner.id);
  const left = await leaving.leaveDuringFirstAnswer(() =>
    leaving.call(listSharedSearchLinks, {}, listSharedSearchLinksOptions),
  );
  expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
  expect(left.querySignal.aborted).toBe(true);
});

it("shows the people with access only to the owner", async () => {
  const share = await createShare();
  await openLinkAsGuest(share);
  const guest = share.open(share.guest.id);
  await expect(
    guest.call(
      listSharedResourceGrants,
      { sharedResourceId: share.sharedResourceId },
      listSharedResourceGrantsOptions,
    ),
  ).rejects.toThrow("Shared link not found");
  expect(guest.queries).toHaveLength(1);
});

it("records the grant and the visit of a guest who leaves while the link opens", async () => {
  const share = await createShare();
  const guest = share.open(share.guest.id);
  const left = await guest.leaveDuringFirstAnswer(() =>
    guest.call(
      getSharedResource,
      { token: share.token },
      getSharedResourceOptions,
    ),
  );
  expect(left.querySignal.aborted).toBe(false);
  left.release();

  const rows = await share.backend.waitFor(
    async () => {
      const { rows } = await share.backend.db.query(
        `select g.role, v.view_count
           from public.shared_resource_grants g
           join public.shared_resource_visits v
             on v.shared_resource_id = g.shared_resource_id
            and v.user_id = g.grantee_user_id
          where g.shared_resource_id = $1 and g.grantee_user_id = $2`,
        [share.sharedResourceId, share.guest.id],
      );
      return rows.length ? rows : null;
    },
    { description: "grant and visit after the guest left" },
  );
  expect(rows).toEqual([{ role: "viewer", view_count: 1 }]);
});
