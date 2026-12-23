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

/** Two imports with a deferred save, and a store that keeps its value. */
async function setupImportWithStore(stored: unknown = null) {
  const store = { value: stored };
  const cacheGate = Promise.withResolvers<void>();
  const saveGate = Promise.withResolvers<void>();
  const saves: unknown[] = [];
  const failedInboxUrls: string[] = [];
  const entity = {
    id: "saved-page",
    type: "web",
    title: "Saved page",
    url: "https://example.com/one",
    created_at: 1,
    updated_at: 1,
  };
  const { globalLogic, capturedErrors } = await setupGlobalUILogicTest({
    initialUser: buildTestUser(),
    remote: {
      globalUI: {
        getSaveContentBulkImportProgressCache: async () => {
          await cacheGate.promise;
          return structuredClone(store.value);
        },
        setSaveContentBulkImportProgressCache: async (value: unknown) => {
          store.value = structuredClone(value);
        },
        clearSaveContentBulkImportProgressCache: async () => {
          store.value = null;
        },
      },
      pageInteractions: {
        getSaveContentBulkImportProgress: async (request: {
          processingRequestIds: string[];
        }) => ({
          items: request.processingRequestIds.map((processingRequestId) => ({
            processingRequestId,
            url: "",
            status: "queued",
          })),
        }),
        saveContentEntity: async (request: unknown) => {
          saves.push(request);
          await saveGate.promise;
          return entity;
        },
        saveContentEntityBatch: async (request: { items: unknown[] }) => {
          saves.push(request);
          await saveGate.promise;
          return {
            results: request.items.map((_, index) => ({
              ok: true,
              queued: true,
              processingRequestId: `new-request-${index}`,
            })),
          };
        },
        deleteFailedUrlInboxEntryByNormalizedUrl: async () => {},
        upsertFailedUrlInboxEntry: async (entry: { url: string }) => {
          failedInboxUrls.push(entry.url);
          return { id: `inbox-${failedInboxUrls.length}` };
        },
      },
    },
  });
  globalLogic.setUsageEntitlement({
    createdAt: 1,
    updatedAt: 1,
    status: "active",
    usageBalancePaygMicros: 5_000_000,
  });
  return {
    globalLogic,
    capturedErrors,
    store,
    cacheGate,
    saveGate,
    saves,
    failedInboxUrls,
  };
}

const twoUrls = ["https://example.com/one", "https://example.com/two"];

it("keeps a stored import when a new import starts during the restore", async () => {
  const test = await setupImportWithStore({ ...cachedJob, userId: "user-1" });
  const { globalLogic, store } = test;
  const restore = globalLogic.hydrateSaveContentBulkImportProgressFromCache();
  test.saveGate.resolve();
  await globalLogic.importDashboardUrls({ urls: twoUrls });
  test.cacheGate.resolve();
  await restore;

  const jobIds = globalLogic.state.saveContentBulkImportProgress?.jobs.map(
    (job) => job.id,
  );
  expect(jobIds).toHaveLength(2);
  expect(jobIds).toContain("job-1");
  await expect
    .poll(() => (store.value as typeof cachedJob | null)?.jobs.length)
    .toBe(2);
});

it.each([
  { label: "one link", urls: twoUrls.slice(0, 1) },
  { label: "a batch", urls: twoUrls },
])(
  "keeps a late save reply for $label out of the next account",
  async ({ urls }) => {
    const test = await setupImportWithStore();
    const { globalLogic } = test;
    test.cacheGate.resolve();
    await globalLogic.hydrateSaveContentBulkImportProgressFromCache();
    const importing = globalLogic.importDashboardUrls({ urls });
    await vi.waitFor(() => expect(test.saves).toHaveLength(1));

    globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "user-2" }));
    await globalLogic.hydrateSaveContentBulkImportProgressFromCache();
    test.saveGate.resolve();
    await importing;

    expect(globalLogic.state.saveContentBulkImportProgress).toBeNull();
    expect(globalLogic.state.pendingSearchEntries).toEqual({});
    expect(globalLogic.state.contentEntities).toEqual({});
    expect(test.store.value).toBeNull();
  },
);

it("keeps a late save failure out of the inbox of the next account", async () => {
  const test = await setupImportWithStore();
  const { globalLogic } = test;
  test.cacheGate.resolve();
  await globalLogic.hydrateSaveContentBulkImportProgressFromCache();
  const importing = globalLogic.importDashboardUrls({ urls: twoUrls });
  await vi.waitFor(() => expect(test.saves).toHaveLength(1));

  globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "user-2" }));
  await globalLogic.hydrateSaveContentBulkImportProgressFromCache();
  test.saveGate.reject(new Error("Server unavailable"));
  await expect(importing).rejects.toThrow("Server unavailable");

  expect(test.failedInboxUrls).toEqual([]);
  expect(globalLogic.state.saveContentBulkImportProgress).toBeNull();
  expect(globalLogic.state.pendingSearchEntries).toEqual({});
  expect(test.capturedErrors).toContainEqual(
    expect.objectContaining({
      error: expect.objectContaining({ message: "Server unavailable" }),
    }),
  );
});

it("only logs a failed write of the import progress", async () => {
  const messages: unknown[] = [];
  const { globalLogic, logger } = await setupGlobalUILogicTest({
    initialUser: buildTestUser(),
    remote: {
      globalUI: {
        getSaveContentBulkImportProgressCache: async () => null,
        clearSaveContentBulkImportProgressCache: async () => {
          throw new Error("Storage is full");
        },
      },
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
});
