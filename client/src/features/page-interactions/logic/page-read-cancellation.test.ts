import { expect, it } from "vitest";
import {
  holdCloudCalls,
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { RemoteClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";

type Modules = Awaited<ReturnType<typeof setupSharedReadApp>>["bgModules"];
type PageInteractions = Modules["pageInteractions"];

const OWN_NOTES = "get_current_user_page_annotations_grouped";
const SHARED_NOTES = "get_social_page_annotations";
const SAVE_STATUS = "get_content_processing_wait_status";
const SAVES = "content_processing_requests";
const id = crypto.randomUUID();

/** Each read with the last path segment of its first database request. */
const reads: [
  name: string,
  path: string,
  read: (pages: PageInteractions) => Promise<unknown>,
][] = [
  [
    "own notes",
    OWN_NOTES,
    (pages) =>
      pages.getReferencesForContentId({
        contentId: id,
        noteAuthorScope: "own",
      }),
  ],
  [
    "shared notes",
    SHARED_NOTES,
    (pages) =>
      pages.getReferencesForContentId({
        contentId: id,
        noteAuthorScope: "shared",
      }),
  ],
  [
    "all notes",
    OWN_NOTES,
    (pages) => pages.getReferencesForContentId({ contentId: id }),
  ],
  [
    "note relationships",
    "get_annotation_relationship_context",
    (pages) =>
      pages.getReferencesForContentId({
        contentId: id,
        mode: "annotation-relationships",
      }),
  ],
  [
    "import progress",
    SAVES,
    (pages) =>
      pages.getSaveContentBulkImportProgress({ processingRequestIds: [id] }),
  ],
  [
    "transcription progress",
    "get_content_processing_transcription_progress",
    (pages) => pages.getContentProcessingTranscriptionProgress({ jobId: id }),
  ],
  [
    "active save",
    SAVES,
    (pages) =>
      pages.getActiveContentProcessingJobIdForContentEntity({
        contentEntityId: id,
        createdAfter: new Date(0).toISOString(),
      }),
  ],
  [
    "save status",
    SAVE_STATUS,
    (pages) => pages.getContentProcessingJobStatus({ jobId: id }),
  ],
  ["tags", "user_tags", (pages) => pages.getTagEntities({ tag_ids: [id] })],
  ["all tags", "user_tags", (pages) => pages.getAllTagEntities()],
];

async function setup() {
  const app = await setupSharedReadApp();
  const caller = new AbortController();
  const { pageInteractions } = (app.bgModules as RemoteClient<Modules>)({
    signal: caller.signal,
  });
  return { ...app, caller, pages: pageInteractions };
}

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 20));

it.each(reads)(
  "stops the %s request with the caller",
  async (_name, path, read) => {
    const { caller, holdNext, pages, paths } = await setup();
    const gate = holdNext(path);
    const result = read(pages);
    const request = await gate.reached;
    const sent = paths.length;
    caller.abort();

    await expect(result).rejects.toBe(caller.signal.reason);
    expect(request.signal.aborted).toBe(true);
    gate.release();
    await nextTask();
    expect(paths).toHaveLength(sent);
  },
);

it.each(reads)(
  "sends no %s request when the caller leaves during the session check",
  async (_name, path, read) => {
    const { caller, pages, paths, services } = await setup();
    const { auth } = services;
    const lookup = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const { getCurrentUser } = auth;
    auth.getCurrentUser = async () => {
      started.resolve();
      await lookup.promise;
      return getCurrentUser();
    };
    const sent = paths.filter((entry) => entry === path).length;
    const result = read(pages);
    await started.promise;
    caller.abort();

    await expect(result).rejects.toBe(caller.signal.reason);
    lookup.resolve();
    await nextTask();
    expect(paths.filter((entry) => entry === path)).toHaveLength(sent);
  },
);

it.each(reads)(
  "stops the %s request when the module closes",
  async (_name, path, read) => {
    const { bgModules, holdNext, modules } = await setup();
    const gate = holdNext(path);
    const result = expect(
      read(bgModules.pageInteractions),
    ).rejects.toMatchObject({ name: "AbortError" });
    const request = await gate.reached;
    await modules.pageInteractions.cleanup();

    await result;
    expect(request.signal.aborted).toBe(true);
  },
);

it("stops the profile request of note authors with the caller", async () => {
  const { caller, cloud, firstUser, pages } = await setup();
  const requests = holdCloudCalls(cloud, "get-user-profiles-by-ids");
  const result = pages.getUserProfilesByIds({ userIds: [firstUser.id] });
  const request = await requests.next();
  caller.abort();

  await expect(result).rejects.toBe(caller.signal.reason);
  expect(request.signal?.aborted).toBe(true);
});

it("stops the author request of loaded notes with the caller", async () => {
  const app = await setup();
  const { note, page } = await seedOwnNote(app);
  const read = () =>
    app.pages.getReferencesForContentId({
      contentId: page,
      noteAuthorScope: "own",
    });
  const loaded = await read();
  expect(loaded.contentEntities.map((entity) => entity.id)).toContain(note);
  expect(loaded.userProfiles).toMatchObject([{ userId: app.firstUser.id }]);

  const gate = app.holdNext("user_public_profiles");
  const result = read();
  const request = await gate.reached;
  app.caller.abort();

  await expect(result).rejects.toBe(app.caller.signal.reason);
  expect(request.signal.aborted).toBe(true);
});

it("reads the AI connections only for a caller that still waits for the finished save", async () => {
  const app = await setup();
  const { rows } = await app.sql.query<{ id: string }>(
    "insert into public.content_processing_requests(user_id,source,original_payload,overall_status) values ($1,'save-content','{}','completed') returning id",
    [app.firstUser.id],
  );
  const read = () =>
    app.pages.getContentProcessingJobStatus({ jobId: rows[0].id });
  app.paths.length = 0;
  await expect(read()).resolves.toMatchObject({
    jobId: rows[0].id,
    overallStatus: "completed",
  });
  expect(app.paths).toEqual([SAVE_STATUS, SAVES]);

  const gate = app.holdNext(SAVE_STATUS);
  const result = read();
  await gate.reached;
  app.caller.abort();
  await expect(result).rejects.toBe(app.caller.signal.reason);
  gate.release();
  await nextTask();
  expect(app.paths).toEqual([SAVE_STATUS, SAVES, SAVE_STATUS]);
});

it.each(reads.filter(([name]) => name !== "tags"))(
  "gives the caller the failure of the %s request",
  async (_name, path, read) => {
    const { holdNext, pages } = await setup();
    const gate = holdNext(path);
    const result = expect(read(pages)).rejects.toMatchObject({
      message: expect.stringContaining("connection lost"),
    });
    await gate.reached;
    gate.fail(new Error("connection lost"));

    await result;
  },
);

it("still gives no tags when the tag request fails", async () => {
  const { holdNext, pages } = await setup();
  const gate = holdNext("user_tags");
  const result = pages.getTagEntities({ tag_ids: [id] });
  await gate.reached;
  gate.fail(new Error("connection lost"));

  await expect(result).resolves.toEqual([]);
});
