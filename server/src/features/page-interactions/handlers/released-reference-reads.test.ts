import { expect, it, onTestFinished } from "vitest";
import { hashSecretToken } from "@app/common/features/core/utils/secret-token";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import { ContentBodyStorage } from "../../content-bodies/storage/content-body-storage";
import { createPageInteractionsStorage } from "../../core/live/create-page-interactions-storage";
import { openObjectStorage } from "../../core/live/object-storage";
import { createTestBackend } from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import { createTestBackendServices } from "../../core/tests/test-services";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { SharingStorage } from "../../sharing/storage/sharing-storage";
import { createSharingAccessWorkflow } from "../../sharing/utils/access";
import {
  getContentReferencesOptions,
  GetContentReferencesLogic,
  getReferencedContentForContentId,
  getReferencesForContentId,
} from "./get-content-references";
import {
  getContentEntities,
  GetContentEntitiesLogic,
  getContentEntitiesOptions,
} from "./get-content-entities";
import {
  getPdfViewerSource,
  GetPdfViewerSourceLogic,
  getPdfViewerSourceOptions,
} from "./get-pdf-viewer-source";

type SharedPage = Awaited<ReturnType<typeof createSharedPage>>;

/** A page with a public and a private note of its owner, shared by link. */
async function createSharedPage() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const owner = await backend.createUser();
  const guest = await backend.createUser();
  const { crypto: tokenCrypto } = createTestBackendServices({
    db: backend.serviceClient,
  });
  const { baseUrl, serviceRoleKey } = backend.stack;
  const contentBodies = new ContentBodyStorage(
    openObjectStorage({
      publicOrigin: baseUrl,
      serviceKey: serviceRoleKey,
      fetch: withMemexApiRequests(fetch, [baseUrl]),
    }),
  );
  const pageId = crypto.randomUUID();
  const noteId = crypto.randomUUID();
  const privateNoteId = crypto.randomUUID();
  const sharedResourceId = crypto.randomUUID();
  const token = crypto.randomUUID();
  const note = (id: string, metadata: { private?: boolean }) => ({
    id,
    type: "annotation" as const,
    user_id: owner.id,
    external_id: id,
    metadata: {
      text: "A note",
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "A note" }] },
        ],
      },
      ...metadata,
    },
  });
  const entry = (content_id: string) => ({ user_id: owner.id, content_id });
  for (const insert of [
    backend.serviceClient.from("content_entities").insert([
      {
        id: pageId,
        type: "chatThread",
        user_id: owner.id,
        external_id: pageId,
        metadata: {},
      },
      note(noteId, {}),
      note(privateNoteId, { private: true }),
    ]),
    backend.serviceClient
      .from("user_content_entities")
      .insert([entry(pageId), entry(noteId), entry(privateNoteId)]),
    backend.serviceClient.from("content_entities_relationships").insert(
      [noteId, privateNoteId].map((source_id) => ({
        source_id,
        target_id: pageId,
      })),
    ),
    backend.serviceClient.from("shared_resources").insert({
      id: sharedResourceId,
      owner_user_id: owner.id,
      resource_type: "library_entry",
      resource_id: pageId,
      external_id: pageId,
      access_mode: "public_link",
      public_token: token,
      public_token_hash: await hashSecretToken(tokenCrypto, token),
      metadata: {},
    }),
  ]) {
    const { error } = await insert;
    if (error) throw error;
  }

  const open = (userId: string | null) =>
    createCaller({
      backend,
      userId,
      buildDeps: (db) => {
        const storage = {
          contentBodies,
          pageInteractions: createPageInteractionsStorage({
            db,
            contentBodies,
            getServerTimestamp: Date.now,
          }),
          sharing: new SharingStorage({ db }),
          user: new UsersStorage({ storage: db }),
        } as never;
        const services = { crypto: tokenCrypto };
        const sharingAccessWorkflow = createSharingAccessWorkflow();
        const logicDeps = { storage, services, sharingAccessWorkflow };
        const logic = new GetContentReferencesLogic(logicDeps);
        const pages = new GetContentEntitiesLogic(logicDeps);
        const viewer = new GetPdfViewerSourceLogic({
          storage,
          sourceStorageBucket: "pdf-assets",
        });
        return {
          ...logicDeps,
          pageInteractionsRuntimeWorkflow: {
            getReferencesForContentId: logic.getReferences.bind(logic),
            getReferencedContentForContentId:
              logic.getReferencedContent.bind(logic),
            getContentEntities: pages.execute.bind(pages),
            getPdfViewerSource: viewer.execute.bind(viewer),
          },
        };
      },
    });
  return {
    backend,
    owner,
    guest,
    pageId,
    noteId,
    privateNoteId,
    sharedResourceId,
    token,
    open,
  };
}

const handlers = {
  notes: getReferencesForContentId,
  "referenced content": getReferencedContentForContentId,
};

it.each(["notes", "referenced content"] as const)(
  "stops the read of the %s of a share when the caller leaves",
  async (name) => {
    const { owner, pageId, sharedResourceId, open } = await createSharedPage();
    const input = { contentId: pageId, sharedResourceId };
    const read = ({ call }: ReturnType<typeof open>) =>
      call(handlers[name], input, getContentReferencesOptions);

    const leaving = open(owner.id);
    const left = await leaving.leaveDuringFirstAnswer(() => read(leaving));
    expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
    expect(left.querySignal.aborted).toBe(true);
    left.release();

    // A complete run takes longer than the rest of the released one.
    const staying = open(owner.id);
    await read(staying);
    expect(staying.queries.length).toBeGreaterThan(1);
    expect(leaving.queries).toHaveLength(1);
  },
);

it("shows a private note only to its owner", async () => {
  const page = await createSharedPage();
  const notesFor = async (userId: string | null) => {
    const references = (await page
      .open(userId)
      .call(
        getReferencesForContentId,
        { contentId: page.pageId, publicToken: page.token },
        getContentReferencesOptions,
      )) as { contentEntities: { id: string }[] };
    return references.contentEntities.map(({ id }) => id).sort();
  };
  expect(await notesFor(page.owner.id)).toEqual(
    [page.noteId, page.privateNoteId].sort(),
  );
  expect(await notesFor(page.guest.id)).toEqual([page.noteId]);
  expect(await notesFor(null)).toEqual([page.noteId]);
});

const linkReads = {
  notes: (page) => (caller) =>
    caller.call(
      getReferencesForContentId,
      { contentId: page.pageId, publicToken: page.token },
      getContentReferencesOptions,
    ),
  page: (page) => (caller) =>
    caller.call(
      getContentEntities,
      { contentIds: [page.pageId], publicToken: page.token },
      getContentEntitiesOptions,
    ),
  pdf: (page) => (caller) =>
    caller.call(
      getPdfViewerSource,
      { contentId: page.pageId, publicToken: page.token },
      getPdfViewerSourceOptions,
    ),
} satisfies Record<
  string,
  (
    page: SharedPage,
  ) => (caller: ReturnType<SharedPage["open"]>) => Promise<unknown>
>;

it.each(["notes", "page", "pdf"] as const)(
  "stores the grant of a guest who leaves while a link opens, and reads no %s",
  async (name) => {
    const page = await createSharedPage();
    const { backend, guest, sharedResourceId, open } = page;
    const read = linkReads[name](page);
    const leaving = open(guest.id);
    const left = await leaving.leaveDuringFirstAnswer(() => read(leaving));
    expect(left.querySignal.aborted).toBe(false);
    left.release();
    expect(await left.outcome).toBeInstanceOf(RequestCancelledError);

    const rows = await backend.waitFor(
      async () => {
        const { rows } = await backend.db.query(
          `select role from public.shared_resource_grants
          where shared_resource_id = $1 and grantee_user_id = $2`,
          [sharedResourceId, guest.id],
        );
        return rows.length ? rows : null;
      },
      { description: "grant after the guest left" },
    );
    expect(rows).toEqual([{ role: "viewer" }]);

    // A complete run takes longer than the rest of the released one.
    const staying = open(guest.id);
    await read(staying);
    const contentReads = ({ queries }: typeof staying) =>
      queries.filter((query) => !/\/shared_resource(s|_grants)$/.test(query));
    expect(contentReads(staying)).not.toEqual([]);
    expect(contentReads(leaving)).toEqual([]);
  },
);
