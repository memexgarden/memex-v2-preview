import { expect, it, onTestFinished, vi } from "vitest";
import { setupGlobalUILogicTest } from "./test-fixtures/global-ui-harness";
import {
  importUrls,
  setupBulkImportApp,
  storedImport,
} from "./test-fixtures/bulk-import-app";

/** Two open tabs of one account. Both share the background and its storage. */
async function setupTwoTabs() {
  const app = await setupBulkImportApp();
  const { id } = app.firstUser;
  app.save.resolve();
  const { globalLogic: otherTab } = await setupGlobalUILogicTest({
    initialUser: app.firstUser,
    modules: app.modules,
  });
  otherTab.setUsageEntitlement({
    createdAt: 1,
    updatedAt: 1,
    status: "active",
    usageBalancePaygMicros: 5_000_000,
  });
  const tab = app.globalLogic;
  const openBoth = async () => {
    await tab.hydrateSaveContentBulkImportProgressFromCache();
    await otherTab.hydrateSaveContentBulkImportProgressFromCache();
  };
  const jobIds = async () =>
    (await app.storedJobs(id)).map((job) => job.id).sort();
  const liveIds = (logic: typeof tab) =>
    logic.state.saveContentBulkImportProgress?.jobs.map((job) => job.id) ?? [];
  return { app, id, tab, otherTab, openBoth, jobIds, liveIds };
}

it("stores the queued imports of both tabs", async () => {
  const { tab, otherTab, openBoth, jobIds, liveIds } = await setupTwoTabs();
  await openBoth();

  await tab.importDashboardUrls({ urls: importUrls });
  await vi.waitFor(async () => expect(await jobIds()).toEqual(liveIds(tab)));
  await otherTab.importDashboardUrls({
    urls: ["https://example.com/three", "https://example.com/four"],
  });

  const both = [...liveIds(tab), ...liveIds(otherTab)].sort();
  expect(both).toHaveLength(2);
  await vi.waitFor(async () => expect(await jobIds()).toEqual(both));
}, 30_000);

it("keeps the queued import of the other tab when this tab has none", async () => {
  const { tab, otherTab, openBoth, jobIds, liveIds, app } =
    await setupTwoTabs();
  await openBoth();
  await tab.importDashboardUrls({ urls: importUrls });
  await vi.waitFor(async () => expect(await jobIds()).toEqual(liveIds(tab)));
  const cleared = vi.spyOn(
    app.modules.globalUI.remoteInterface,
    "clearSaveContentBulkImportProgressCache",
  );

  otherTab.hideSaveContentBulkImportProgress();

  await vi.waitFor(() => expect(cleared).toHaveBeenCalledOnce());
  await cleared.mock.results[0]!.value;
  expect(await jobIds()).toEqual(liveIds(tab));
}, 30_000);

it("removes a restored import that this tab finished, and keeps the other one", async () => {
  const { app, id, tab, otherTab, openBoth, jobIds, liveIds } =
    await setupTwoTabs();
  const earlier = await app.queueRequest(id, "https://example.com/earlier");
  await app.storeProgress(id, storedImport(id, earlier));
  await openBoth();
  expect(liveIds(otherTab)).toEqual(["earlier"]);
  await tab.importDashboardUrls({ urls: importUrls });
  const imported = liveIds(tab).filter((jobId) => jobId !== "earlier");
  await vi.waitFor(async () =>
    expect(await jobIds()).toEqual(["earlier", ...imported].sort()),
  );

  await app.sql.query(
    "update public.content_processing_requests set overall_status = 'failed', fetch_status = 'failed' where id = $1",
    [earlier],
  );
  await otherTab.hydrateSaveContentBulkImportProgressFromCache();

  await vi.waitFor(async () => expect(await jobIds()).toEqual(imported));
}, 30_000);

it("does not store an import again that the other tab finished", async () => {
  const { app, id, tab, otherTab, openBoth, jobIds } = await setupTwoTabs();
  const earlier = await app.queueRequest(id, "https://example.com/earlier");
  await app.storeProgress(id, storedImport(id, earlier));
  const { remoteInterface } = app.modules.pageInteractions;
  const readProgress = remoteInterface.getSaveContentBulkImportProgress;
  const poll =
    Promise.withResolvers<Awaited<ReturnType<typeof readProgress>>>();
  onTestFinished(() => poll.resolve({ items: [] }));
  // The first tab reads once to open and then polls. An answer to its poll
  // would tell it that the import failed, and it would have nothing to store.
  vi.spyOn(remoteInterface, "getSaveContentBulkImportProgress")
    .mockImplementationOnce(readProgress)
    .mockReturnValueOnce(poll.promise);
  await openBoth();
  expect(tab.state.saveContentBulkImportPollState).toBe("running");
  await app.sql.query(
    "update public.content_processing_requests set overall_status = 'failed', fetch_status = 'failed' where id = $1",
    [earlier],
  );
  await otherTab.hydrateSaveContentBulkImportProgressFromCache();
  await vi.waitFor(async () => expect(await jobIds()).toEqual([]));
  const stored = vi.spyOn(
    app.modules.globalUI.remoteInterface,
    "setSaveContentBulkImportProgressCache",
  );

  expect(app.itemStates()).toEqual(["queued"]);
  tab.toggleSaveContentBulkImportFailures();

  await vi.waitFor(() => expect(stored).toHaveBeenCalledOnce());
  await stored.mock.results[0]!.value;
  expect(await jobIds()).toEqual([]);
}, 30_000);

it("keeps the finished links of both tabs and removes a finished import", async () => {
  const { app, id } = await setupTwoTabs();
  const { globalUI } = app.modules;
  const item = (processingRequestId: string) => ({
    processingRequestId,
    url: `https://example.com/${processingRequestId}`,
    status: "succeeded" as const,
  });
  const job = (jobId: string, requestIds: string[]) => ({
    id: jobId,
    trigger: "add-content" as const,
    items: requestIds.map(item),
    tagIds: [],
    isExpanded: false,
    createdAt: 1,
  });
  await app.storeProgress(id, {
    version: 1,
    userId: id,
    jobs: [job("open", ["first", "second", "third"]), job("done", ["single"])],
  });
  const fetched = (...fetchedRequestIds: string[]) =>
    globalUI.remoteInterface.setSaveContentBulkImportProgressCache({
      version: 1,
      userId: id,
      jobs: [],
      change: { fetchedRequestIds },
    });

  await Promise.all([fetched("first", "single"), fetched("second")]);

  expect(await app.storedJobs(id)).toEqual([
    {
      ...job("open", []),
      items: [
        { ...item("first"), entityFetched: true },
        { ...item("second"), entityFetched: true },
        item("third"),
      ],
    },
  ]);
}, 30_000);
