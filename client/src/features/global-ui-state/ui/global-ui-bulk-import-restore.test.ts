import { expect, it, onTestFinished, vi } from "vitest";
import {
  importUrls,
  setupBulkImportApp,
  storedImport,
} from "./test-fixtures/bulk-import-app";

it("keeps a stored import when a new import starts during the restore", async () => {
  const app = await setupBulkImportApp();
  const { globalLogic, firstUser } = app;
  const { id } = firstUser;
  const earlier = await app.queueRequest(id, "https://example.com/earlier");
  await app.storeProgress(id, storedImport(id, earlier));
  const releaseReads = app.holdProgressReads();
  const restore = globalLogic.hydrateSaveContentBulkImportProgressFromCache();
  app.save.resolve();
  await globalLogic.importDashboardUrls({ urls: importUrls });
  releaseReads();
  await restore;

  const jobs = globalLogic.state.saveContentBulkImportProgress?.jobs ?? [];
  expect(jobs).toHaveLength(2);
  expect(jobs.map((job) => job.id)).toContain("earlier");
  await vi.waitFor(async () =>
    expect(await app.storedJobs(id)).toHaveLength(2),
  );
}, 30_000);

it("removes a stored import that has already finished", async () => {
  const app = await setupBulkImportApp();
  const { id } = app.firstUser;
  const stored = storedImport(id, crypto.randomUUID());
  for (const item of stored.jobs[0].items) item.status = "failed";
  await app.storeProgress(id, stored);
  expect(await app.storedJobs(id)).toHaveLength(1);

  await app.globalLogic.hydrateSaveContentBulkImportProgressFromCache();

  await vi.waitFor(async () => expect(await app.storedJobs(id)).toEqual([]));
}, 30_000);

it.each([
  { label: "one link", urls: importUrls.slice(0, 1) },
  { label: "a batch", urls: importUrls },
])(
  "keeps a late save reply for $label out of the next account",
  async ({ urls }) => {
    const app = await setupBulkImportApp();
    const { globalLogic, firstUser, secondUser } = app;
    await app.signIn(firstUser);
    const importing = globalLogic.importDashboardUrls({ urls });
    await vi.waitFor(() => expect(app.saves).toHaveLength(1));

    await app.signIn(secondUser);
    app.save.resolve();
    await importing;

    expect(globalLogic.state.saveContentBulkImportProgress).toBeNull();
    expect(app.rows()).toEqual([]);
    expect(globalLogic.state.contentEntities).toEqual({});
    await vi.waitFor(async () =>
      expect(await app.storedJobs(firstUser.id)).toHaveLength(
        urls.length > 1 ? 1 : 0,
      ),
    );
    expect(await app.storedJobs(secondUser.id)).toEqual([]);
  },
  30_000,
);

it("keeps a late save failure out of the page and inbox of the next account", async () => {
  const app = await setupBulkImportApp();
  const { globalLogic, firstUser, secondUser } = app;
  await app.signIn(firstUser);
  const importing = globalLogic.importDashboardUrls({ urls: importUrls });
  await vi.waitFor(() => expect(app.saves).toHaveLength(1));

  await app.signIn(secondUser);
  app.save.reject(new Error("Server unavailable"));
  await expect(importing).rejects.toThrow("Server unavailable");

  expect(globalLogic.state.saveContentBulkImportProgress).toBeNull();
  expect(app.rows()).toEqual([]);
  expect(await app.storedJobs(secondUser.id)).toEqual([]);
  expect(app.failedUrlAccounts).toEqual([]);
  expect(await app.failedUrls(secondUser.id)).toEqual([]);
  expect(app.capturedErrors).toContainEqual(
    expect.objectContaining({
      error: expect.objectContaining({ message: "Server unavailable" }),
    }),
  );
}, 30_000);

it("only logs a failed write of the import progress", async () => {
  const app = await setupBulkImportApp();
  const { globalLogic, local, logger } = app;
  const messages: unknown[] = [];
  Object.assign(local, {
    remove: async () => {
      throw new Error("Storage is full");
    },
  });
  globalLogic.events.listen((event) => {
    messages.push(event);
  });

  globalLogic.hideSaveContentBulkImportProgress();

  await expect
    .poll(() => logger.entries)
    .toContainEqual(
      expect.objectContaining({
        message: "Failed to persist save-content bulk import progress",
      }),
    );
  expect(messages).toEqual([]);
}, 30_000);

it("finishes the other links when the page throws during one completion", async () => {
  const app = await setupBulkImportApp();
  const { globalLogic, firstUser } = app;
  for (const url of importUrls) await app.addFailedUrl(firstUser.id, url);
  await app.signIn(firstUser);
  app.save.resolve();
  await globalLogic.importDashboardUrls({ urls: importUrls });
  // The first status read must end before the server finishes the links.
  await vi.waitFor(() =>
    expect(globalLogic.state.saveContentBulkImportPollState).toBe("success"),
  );
  await app.finishImports(firstUser.id);
  const finished = new Set<string>();
  let thrown = false;
  onTestFinished(
    globalLogic.subscribe(() => {
      const [job] = globalLogic.state.saveContentBulkImportProgress?.jobs ?? [];
      finished.add(
        String(job?.items.map((item) => item.entityFetched === true)),
      );
      // The completion of the first link removes its pending row.
      if (thrown || app.rows().length !== 1) return;
      thrown = true;
      throw new Error("Page failed");
    }),
  );

  await globalLogic.hydrateSaveContentBulkImportProgressFromCache();

  // The next read finishes the first link.
  await vi.waitFor(() =>
    expect([...finished]).toEqual(["false,false", "false,true", "true,true"]),
  );
  await vi.waitFor(async () =>
    expect(await app.failedUrls(firstUser.id)).toEqual([]),
  );
  expect(await app.storedJobs(firstUser.id)).toEqual([]);
}, 30_000);

it("stops the previous progress request when another restore starts", async () => {
  const app = await setupBulkImportApp();
  const { globalLogic, firstUser } = app;
  const { id } = firstUser;
  const earlier = await app.queueRequest(id, "https://example.com/earlier");
  await app.storeProgress(id, storedImport(id, earlier));
  const gate = app.holdNext("content_processing_requests");
  const first = globalLogic.hydrateSaveContentBulkImportProgressFromCache();
  const request = await gate.reached;

  await globalLogic.hydrateSaveContentBulkImportProgressFromCache();
  await first;
  expect(request.signal.aborted).toBe(true);
  gate.release();
  expect(app.itemStates()).toEqual(["queued"]);
}, 30_000);

it("stops the progress poll when the page closes", async () => {
  const app = await setupBulkImportApp();
  const gate = app.holdNext("content_processing_requests");
  app.save.resolve();
  await app.globalLogic.importDashboardUrls({ urls: importUrls });
  const request = await gate.reached;

  await app.globalLogic.cleanup();
  expect(request.signal.aborted).toBe(true);
  gate.release();
}, 30_000);

it("keeps an accepted batch when the page closes before the save reply", async () => {
  const app = await setupBulkImportApp();
  const importing = app.globalLogic.importDashboardUrls({ urls: importUrls });
  await vi.waitFor(() => expect(app.saves).toHaveLength(1));

  await app.globalLogic.cleanup();
  app.save.resolve();
  await importing;

  const { rows } = await app.sql.query<{ url: string }>(
    "select original_payload->'data'->>'url' as url from public.content_processing_requests where user_id = $1 and source = 'save-content-bulk-import-item' order by url",
    [app.firstUser.id],
  );
  expect(rows.map((row) => row.url)).toEqual(importUrls);
}, 30_000);
