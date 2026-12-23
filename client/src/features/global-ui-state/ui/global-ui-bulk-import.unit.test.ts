// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

const OPTIMISTIC_PREFIX = "optimistic-save-content-import:";

type ProgressItem = {
  processingRequestId: string;
  url: string;
  status: "queued" | "running" | "succeeded" | "failed";
  error?: string;
};

function setupBulkImportTest(params: {
  cachedState?: unknown;
  progressItems?: ProgressItem[];
  initialUser?: ReturnType<typeof buildTestUser>;
  batchGate?: Promise<void>;
}) {
  const cacheWrites: unknown[] = [];
  const cacheClears: number[] = [];
  const failedInboxUrls: string[] = [];
  const remote = {
    globalUI: {
      getSaveContentBulkImportProgressCache: async () => params.cachedState,
      setSaveContentBulkImportProgressCache: async (value: unknown) => {
        cacheWrites.push(value);
      },
      clearSaveContentBulkImportProgressCache: async () => {
        cacheClears.push(Date.now());
      },
    },
    pageInteractions: {
      getSaveContentBulkImportProgress: async () => ({
        items: params.progressItems ?? [],
      }),
      upsertFailedUrlInboxEntry: async (entry: { url: string }) => {
        failedInboxUrls.push(entry.url);
        return { id: `inbox-${failedInboxUrls.length}` };
      },
      saveContentEntityBatch: async (request: { items: unknown[] }) => {
        await params.batchGate;
        return {
          results: request.items.map(() => ({ ok: false, error: "Rejected" })),
        };
      },
      getContentEntities: async () => [],
    },
  };
  return { remote, cacheWrites, cacheClears, failedInboxUrls };
}

const cachedJob = {
  version: 1,
  jobs: [
    {
      id: "job-1",
      trigger: "add-content",
      items: [
        {
          processingRequestId: "request-1",
          url: "https://example.com/one",
          status: "queued",
        },
      ],
      tagIds: ["tag-1"],
      isExpanded: false,
      createdAt: 10,
    },
  ],
};

describe("global UI bulk import progress", () => {
  it("clears the stored progress when nothing is stored", async () => {
    const test = setupBulkImportTest({ cachedState: null });
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: test.remote,
    });

    await globalLogic.hydrateSaveContentBulkImportProgressFromCache();

    expect(globalLogic.state.saveContentBulkImportProgress).toBeNull();
    expect(test.cacheClears).toHaveLength(1);
  });

  it("restores a stored job and applies the status of its items", async () => {
    const test = setupBulkImportTest({
      cachedState: cachedJob,
      progressItems: [
        {
          processingRequestId: "request-1",
          url: "https://example.com/one",
          status: "failed",
          error: "Page could not be fetched",
        },
      ],
    });
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: test.remote,
    });

    await globalLogic.hydrateSaveContentBulkImportProgressFromCache();

    const [job] = globalLogic.state.saveContentBulkImportProgress?.jobs ?? [];
    expect(job).toMatchObject({
      id: "job-1",
      trigger: "add-content",
      tagIds: ["tag-1"],
      pollState: "success",
      items: [
        {
          processingRequestId: "request-1",
          status: "failed",
          error: "Page could not be fetched",
        },
      ],
    });
  });

  it("removes a stored job that has already finished", async () => {
    const [job] = cachedJob.jobs;
    const test = setupBulkImportTest({
      cachedState: {
        ...cachedJob,
        jobs: [
          {
            ...job,
            items: job.items.map((item) => ({ ...item, status: "failed" })),
          },
        ],
      },
    });
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: test.remote,
    });

    await globalLogic.hydrateSaveContentBulkImportProgressFromCache();

    await vi.waitFor(() => expect(test.cacheClears).toHaveLength(1));
  });

  it("marks a stored item as failed when the background does not know it", async () => {
    const test = setupBulkImportTest({
      cachedState: cachedJob,
      progressItems: [],
    });
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: test.remote,
    });

    await globalLogic.hydrateSaveContentBulkImportProgressFromCache();

    expect(
      globalLogic.state.saveContentBulkImportProgress?.jobs[0]?.items[0],
    ).toMatchObject({
      status: "failed",
      error: "Import status could not be found.",
    });
  });

  it("shows optimistic queued items while the batch save runs", async () => {
    let releaseBatch: () => void = () => {};
    const batchGate = new Promise<void>((resolve) => {
      releaseBatch = resolve;
    });
    const test = setupBulkImportTest({ batchGate });
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: test.remote,
    });
    globalLogic.setUsageEntitlement({
      createdAt: 1,
      updatedAt: 1,
      status: "active",
      usageBalancePaygMicros: 5_000_000,
    });

    const importing = globalLogic.importDashboardUrls({
      urls: ["https://example.com/one", "https://example.com/two"],
      trigger: "search-bar",
    });
    await vi.waitFor(() => {
      expect(globalLogic.state.saveContentBulkImportProgress).not.toBeNull();
    });

    const [job] = globalLogic.state.saveContentBulkImportProgress?.jobs ?? [];
    expect(job).toMatchObject({
      trigger: "search-bar",
      pollState: "running",
      isExpanded: false,
    });
    expect(job.items.map((item) => item.status)).toEqual(["queued", "queued"]);
    expect(
      job.items.every((item) =>
        item.processingRequestId.startsWith(OPTIMISTIC_PREFIX),
      ),
    ).toBe(true);

    releaseBatch();
    await importing;

    const items =
      globalLogic.state.saveContentBulkImportProgress?.jobs[0]?.items ?? [];
    expect(items.map((item) => item.status)).toEqual(["failed", "failed"]);
    expect(test.failedInboxUrls).toHaveLength(2);
  });

  it("toggles the failure list of a job and hides finished jobs", async () => {
    const test = setupBulkImportTest({});
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: test.remote,
    });

    await globalLogic.importDashboardUrls({
      urls: ["https://example.com/one", "https://example.com/two"],
    });
    const jobs = globalLogic.state.saveContentBulkImportProgress?.jobs ?? [];
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.items.map((item) => item.status)).toEqual([
      "failed",
      "failed",
    ]);
    expect(jobs[0]?.items[0]?.error).toEqual(expect.any(String));
    expect(jobs[0]?.isExpanded).toBe(false);

    globalLogic.toggleSaveContentBulkImportFailures();
    expect(
      globalLogic.state.saveContentBulkImportProgress?.jobs[0]?.isExpanded,
    ).toBe(true);
    globalLogic.toggleSaveContentBulkImportFailures(jobs[0]?.id);
    expect(
      globalLogic.state.saveContentBulkImportProgress?.jobs[0]?.isExpanded,
    ).toBe(false);

    globalLogic.hideSaveContentBulkImportProgress();

    expect(globalLogic.state.saveContentBulkImportProgress).toBeNull();
    await vi.waitFor(() => {
      expect(test.cacheClears.length).toBeGreaterThan(0);
    });
  });
});
