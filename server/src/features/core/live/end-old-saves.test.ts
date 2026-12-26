/** Saves that are older than the recovery window, on the real database. */
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect, onTestFinished, test, vi } from "vitest";
import { PageInteractionsStorage } from "@app/common/features/page-interactions/storage/page-interactions-storage";
import { ContentProcessingStorage } from "../../content-processing/storage/content-processing-storage";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import { saveContentEntity } from "../../page-interactions/logic/save-content-entity-logic";
import { createTestBackend } from "../tests/api";
import { createStopPoint } from "../tests/stop-point";
import { hoursAgo, setUpOldRequests } from "../tests/test-old-requests";
import { withShortWaits } from "../tests/with-sleeps";
import { createContentProcessingRecoveryLogic } from "./create-content-processing-recovery";

const message =
  "This save stopped before it finished. Save the item again to retry.";
const SOURCES_OF_OTHERS = [
  ["media-transcription", {}],
  ["auto-tagging-backfill", {}],
  ["save-content-bulk-import", {}],
  ["save-content-bulk-import-item", {}],
  ["memex-v1-page", {}],
] as const;

async function setUp() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const requests = await setUpOldRequests(backend);
  const { deps, own } = requests;

  class OwnRequestsStorage extends ContentProcessingStorage {
    override listOldRequests(
      params: Parameters<ContentProcessingStorage["listOldRequests"]>[0],
    ) {
      return super
        .listOldRequests(params)
        .pipe(Effect.map((ids) => own(ids, (id) => id)));
    }
    override listInterruptedRequests(
      params: Parameters<
        ContentProcessingStorage["listInterruptedRequests"]
      >[0],
    ) {
      return super
        .listInterruptedRequests(params)
        .pipe(Effect.map((rows) => own(rows, ({ id }) => id)));
    }
  }
  const { search } = deps.storage;
  const storage = {
    ...deps.storage,
    contentProcessing: new OwnRequestsStorage({ db: deps.db }),
    // The test has no chunks, and those of other tests are not its own.
    search: Object.assign(Object.create(search) as typeof search, {
      listEntitiesWithPendingSearchChunkEmbeddings: async () => [],
    }),
  };
  return {
    backend,
    ...requests,
    storage,
    recover: () =>
      Effect.runPromise(
        // The recovery waits until a request is 10 seconds old, so that its
        // save can mark it as live. These saves have done that, or never will.
        withShortWaits(
          createContentProcessingRecoveryLogic({
            ...deps,
            storage,
            isServiceRequest: true,
          }).recover(),
        ),
      ),
    async listFailureNotes() {
      const { rows } = await backend.db.query(
        "select failure_message from public.user_failed_url_inbox where user_id = $1",
        [requests.user.id],
      );
      return rows;
    },
    async addEntity(type: string) {
      const { rows } = await backend.db.query<{ id: string }>(
        `insert into public.content_entities (type, user_id, metadata)
         values ($1, $2, '{"title": "Sourdough", "url": "https://en.wikipedia.org/wiki/Sourdough"}')
         returning id`,
        [type, requests.user.id],
      );
      return rows[0]!.id;
    },
  };
}

test("an old save ends as failed and shows among the failed links", async () => {
  const { addRequest, backend, read, recover, user } = await setUp();
  const id = await addRequest({ updated_at: hoursAgo(25) });

  expect(await recover()).toMatchObject({
    endedRequestCount: 1,
    resumedRequestCount: 0,
  });

  expect(await read(id)).toMatchObject({
    overall_status: "failed",
    current_stage: "fetch",
    fetch_status: "failed",
    fetch_error: message,
    last_error_stage: "fetch",
    last_error_message: message,
  });
  expect(
    await new PageInteractionsStorage({
      storage: backend.serviceClient,
    }).listFailedUrlInboxEntries(user.id),
  ).toMatchObject([{ id, failure_message: message }]);
});

test("an old save that stopped after its fetch fails its open stage", async () => {
  const { addEntity, addRequest, listFailureNotes, read, recover } =
    await setUp();
  const id = await addRequest({
    updated_at: hoursAgo(25),
    content_entity_id: await addEntity("web"),
    content_type: "web",
    current_stage: "indexing",
    fetch_status: "completed",
    enrichment_status: "completed",
    indexing_status: "running",
  });

  await recover();

  expect(await read(id)).toMatchObject({
    overall_status: "failed",
    fetch_status: "completed",
    indexing_status: "failed",
    indexing_error: message,
  });
  expect(await listFailureNotes()).toEqual([{ failure_message: message }]);
});

/**
 * Saves a post that is indexed already, in a process that ends at its first
 * request with the text. A day later the recovery finds what it left.
 */
async function cutOffSave(
  { adopt, backend, deps, onRequest, user }: Awaited<ReturnType<typeof setUp>>,
  stopText: string,
) {
  const externalId = randomUUID();
  const contentId = mapSharedContentIdDeterministicSync({
    type: "instagram",
    externalId,
  });
  const data = {
    type: "instagram",
    external_id: externalId,
    url: `https://www.instagram.com/p/${externalId}/`,
  } as const;
  await backend.db.query(
    `insert into public.content_entities
       (id, type, external_id, metadata, lifecycle_status)
     values ($1, 'instagram', $2, $3, 'indexing-done')`,
    [contentId, externalId, data],
  );
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.content_entities where id = $1",
      [contentId],
    );
  });
  const stopPoint = createStopPoint();
  onRequest(stopPoint.reach);
  await stopPoint.runUntil(
    Effect.promise(() =>
      saveContentEntity(
        { data, skipFetchHydration: true, skipBilling: true } as never,
        { ...deps, userId: user.id } as never,
      ),
    ),
    (request) => request.includes(stopText),
  );
  const { rows } = await backend.db.query<{ id: string }>(
    "select id from public.content_processing_requests where user_id = $1",
    [user.id],
  );
  expect(rows).toHaveLength(1);
  adopt(rows[0]!.id);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 25 * 3_600_000 });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  return rows[0]!.id;
}

test("an old save that only misses its tags ends as completed", async () => {
  const setup = await setUp();
  const id = await cutOffSave(setup, "auto_tagging_rules");
  expect(await setup.read(id)).toMatchObject({
    overall_status: "running",
    fetch_status: "completed",
    enrichment_status: "skipped",
    indexing_status: "skipped",
    auto_tagging_status: "pending",
  });

  expect(await setup.recover()).toMatchObject({ endedRequestCount: 1 });

  expect(await setup.read(id)).toMatchObject({
    overall_status: "completed",
    current_stage: "completed",
    auto_tagging_status: "skipped",
    last_error_message: null,
  });
  expect(await setup.listFailureNotes()).toEqual([]);
});

test("an old save that stopped before its search update still fails", async () => {
  const setup = await setUp();
  const id = await cutOffSave(setup, '"indexing_status"');
  expect(await setup.read(id)).toMatchObject({
    overall_status: "running",
    indexing_status: "pending",
    auto_tagging_status: "pending",
  });

  await setup.recover();

  expect(await setup.read(id)).toMatchObject({
    overall_status: "failed",
    indexing_status: "failed",
    auto_tagging_status: "pending",
  });
  expect(await setup.listFailureNotes()).toEqual([
    { failure_message: message },
  ]);
});

/** What earlier versions left: they did not close the tagging of these. */
async function addUntagged(
  { addEntity, addRequest }: Awaited<ReturnType<typeof setUp>>,
  type: string,
) {
  const content_entity_id = await addEntity(type);
  const id = await addRequest({
    updated_at: hoursAgo(25),
    original_payload: page(type),
    content_entity_id,
    content_type: type,
    current_stage: "auto_tagging",
    fetch_status: "completed",
    enrichment_status: "completed",
    indexing_status: "completed",
  });
  return { id, content_entity_id };
}

test("an old highlight that waits for tags ends as completed", async () => {
  const setup = await setUp();
  const { id } = await addUntagged(setup, "selector");

  await setup.recover();

  expect(await setup.read(id)).toMatchObject({
    overall_status: "completed",
    auto_tagging_status: "skipped",
  });
  expect(await setup.listFailureNotes()).toEqual([]);
});

test("an old PDF that waits for tags is only completed when it was read", async () => {
  const setup = await setUp();
  const unread = await addUntagged(setup, "pdf");
  const read = await addUntagged(setup, "pdf");
  await setup.backend.db.query(
    "update public.content_entities set lifecycle_status = 'indexing-done' where id = $1",
    [read.content_entity_id],
  );

  await setup.recover();

  expect(await setup.read(unread.id)).toMatchObject({
    overall_status: "failed",
  });
  expect(await setup.read(read.id)).toMatchObject({
    overall_status: "completed",
  });
});

const page = (type: string) => ({
  data: {
    type,
    url: 'https://en.wikipedia.org/wiki/Sourdough_(bread)?search="rye, 80%"',
  },
});
const readBy = (type: string, status = "completed") => ({
  original_payload: page(type),
  overall_status: status,
  fetch_status: status,
});
const oldPage = {
  created_at: hoursAgo(26),
  updated_at: hoursAgo(25),
  original_payload: page("web"),
};

async function listFailedLinks({
  backend,
  user,
}: Pick<Awaited<ReturnType<typeof setUp>>, "backend" | "user">) {
  const entries = await new PageInteractionsStorage({
    storage: backend.serviceClient,
  }).listFailedUrlInboxEntries(user.id);
  return entries.map(({ id }) => id);
}

test.each(["completed", "running"])(
  "an old save does not show as failed next to a newer %s one",
  async (status) => {
    const setup = await setUp();
    const { addRequest, listFailureNotes, otherProcess, read, recover } = setup;
    const old = await addRequest(oldPage);
    const newer = await addRequest(readBy("web", status));
    const before = await read(newer);

    // A save that runs has a live process.
    await Effect.runPromise(
      otherProcess.hold(`content-processing:${newer}`, Effect.promise(recover)),
    );

    expect(await read(old)).toMatchObject({
      overall_status: "failed",
      fetch_status: "skipped",
      last_error_message: "A newer save replaced this one.",
    });
    expect(await read(newer)).toEqual(before);
    expect(await listFailedLinks(setup)).toEqual([]);
    expect(await listFailureNotes()).toEqual([]);
  },
);

test("a newer save of the same stored content also counts", async () => {
  const { addEntity, addRequest, listFailureNotes, read, recover } =
    await setUp();
  const stored = {
    content_entity_id: await addEntity("web"),
    content_type: "web",
    fetch_status: "completed",
    enrichment_status: "completed",
    indexing_status: "completed",
  };
  const old = await addRequest({
    ...oldPage,
    ...stored,
    current_stage: "indexing",
    indexing_status: "running",
  });
  const newer = await addRequest({ ...stored, overall_status: "completed" });
  const before = await read(newer);

  await recover();

  expect(await read(old)).toMatchObject({
    overall_status: "failed",
    indexing_status: "skipped",
  });
  expect(await read(newer)).toEqual(before);
  expect(await listFailureNotes()).toEqual([]);
});

test("an old save shows as failed when nothing newer stored its page", async () => {
  const setup = await setUp();
  const { addRequest, backend, recover } = setup;
  const other = await backend.createUser();
  const old = await addRequest(oldPage);
  await addRequest({ ...readBy("web"), created_at: hoursAgo(27) });
  await addRequest({ ...readBy("web"), user_id: other.id });
  await addRequest({ ...readBy("web"), source: "auto-tagging-backfill" });
  await addRequest(readBy("selector"));
  await addRequest(readBy("web", "failed"));

  await recover();

  expect(await listFailedLinks(setup)).toEqual([old]);
});

test("an old save that another process works on stays as it is", async () => {
  const { addRequest, otherProcess, read, recover } = await setUp();
  const id = await addRequest({ updated_at: hoursAgo(25) });
  const free = await addRequest({ updated_at: hoursAgo(25) });
  const before = await read(id);

  await Effect.runPromise(
    otherProcess.hold(`content-processing:${id}`, Effect.promise(recover)),
  );

  expect(await read(id)).toEqual(before);
  expect(await read(free)).toMatchObject({ overall_status: "failed" });
});

test("a save that changes while the recovery reads it stays as it is", async () => {
  const { addRequest, backend, onRequest, read, recover } = await setUp();
  const id = await addRequest({ updated_at: hoursAgo(25) });
  let isWritten = false;
  onRequest(async (request) => {
    if (!request.startsWith("PATCH") || !request.includes(id)) return;
    isWritten = true;
    await backend.db.query(
      "update public.content_processing_requests set fetch_attempts = 2 where id = $1",
      [id],
    );
  });

  await recover();

  expect(isWritten).toBe(true);
  expect(await read(id)).toMatchObject({
    overall_status: "running",
    fetch_status: "running",
    fetch_attempts: 2,
  });
});

test("a save that gets its tags at the same time keeps them", async () => {
  const setup = await setUp();
  const { id } = await addUntagged(setup, "web");
  let isWritten = false;
  setup.onRequest(async (request) => {
    if (!request.startsWith("PATCH") || !request.includes(id)) return;
    isWritten = true;
    await setup.backend.db.query(
      "update public.content_processing_requests set auto_tagging_status = 'completed', overall_status = 'completed' where id = $1",
      [id],
    );
  });

  expect(await setup.recover()).toMatchObject({ endedRequestCount: 0 });

  expect(isWritten).toBe(true);
  expect(await setup.read(id)).toMatchObject({
    overall_status: "completed",
    auto_tagging_status: "completed",
  });
  expect(await setup.listFailureNotes()).toEqual([]);
});

test("work that another recovery owns stays as it is", async () => {
  const { addEntity, addRequest, backend, read, recover, user } = await setUp();
  const ids = await Promise.all(
    SOURCES_OF_OTHERS.map(([source]) =>
      addRequest({ source, updated_at: hoursAgo(25) }),
    ),
  );
  const pdfId = await addEntity("pdf");
  await backend.db.query(
    `insert into public.pdf_ingestion_jobs
       (content_entity_id, user_id, status, model, transcription_prompt, source_storage_path)
     values ($1, $2, 'running', 'model', 'prompt', 'path')`,
    [pdfId, user.id],
  );
  const pdf = await addRequest({
    updated_at: hoursAgo(25),
    content_entity_id: pdfId,
    content_type: "pdf",
    current_stage: "auto_tagging",
    fetch_status: "completed",
    enrichment_status: "skipped",
    indexing_status: "skipped",
  });
  const free = await addRequest({ updated_at: hoursAgo(25) });
  const before = await Promise.all([...ids, pdf].map(read));

  await recover();

  expect(await Promise.all([...ids, pdf].map(read))).toEqual(before);
  expect(await read(free)).toMatchObject({ overall_status: "failed" });

  // Without its PDF job, nothing else ends the save.
  await backend.db.query(
    "update public.pdf_ingestion_jobs set status = 'completed' where content_entity_id = $1",
    [pdfId],
  );
  await recover();
  expect(await read(pdf)).toMatchObject({ overall_status: "failed" });
});

test("a save that cannot be ended does not stop the others", async () => {
  const { addRequest, onRequest, read, recover, reported } = await setUp();
  const broken = await addRequest({ updated_at: hoursAgo(26) });
  const next = await addRequest({ updated_at: hoursAgo(25) });
  onRequest(async (request) => {
    if (request.startsWith("PATCH") && request.includes(broken))
      throw new TypeError("fetch failed");
  });

  expect(await recover()).toMatchObject({ endedRequestCount: 1 });

  expect(await read(broken)).toMatchObject({ overall_status: "running" });
  expect(await read(next)).toMatchObject({ overall_status: "failed" });
  expect(reported).toEqual([expect.stringContaining("fetch failed")]);
});

test("a start takes a limited number of old saves, the oldest first", async () => {
  const { addRequest, deps } = await setUp();
  await addRequest({ updated_at: "1990-01-02T00:00:00Z" });
  const oldest = await addRequest({ updated_at: "1990-01-01T00:00:00Z" });

  await expect(
    Effect.runPromise(
      new ContentProcessingStorage({ db: deps.db }).listOldRequests({
        updatedBefore: hoursAgo(24),
        excludedSources: ["none"],
        limit: 1,
      }),
    ),
  ).resolves.toEqual([oldest]);
});

test("only a save that changed in the last 24 hours is resumed", async () => {
  const { addRequest, storage } = await setUp();
  const running = { overall_status: "running", fetch_status: "running" };
  await addRequest({ ...running, updated_at: hoursAgo(24.1) });
  const recent = await addRequest({ ...running, updated_at: hoursAgo(23.9) });

  const rows = await Effect.runPromise(
    storage.contentProcessing.listInterruptedRequests({
      updatedSince: hoursAgo(24),
      excludedSources: [],
    }),
  );

  expect(rows.map(({ id }) => id)).toEqual([recent]);
});
