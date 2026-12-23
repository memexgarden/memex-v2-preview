// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

const urls = ["https://example.com/one", "https://example.com/two"];
const userA = buildTestUser({ id: "user-a" });
const userB = buildTestUser({ id: "user-b" });

type StoredProgress = {
  userId?: string;
  jobs: { id: string; items: { url: string; status: string }[] }[];
};

const earlierImport = {
  version: 1,
  userId: userA.id,
  jobs: [
    {
      id: "earlier",
      trigger: "add-content",
      items: [
        {
          processingRequestId: "earlier-request",
          url: "https://example.com/earlier",
          status: "queued",
        },
      ],
      tagIds: [],
      isExpanded: false,
      createdAt: 1,
    },
  ],
};

/** Imports of two accounts. `server.status` is the status of each queued link. */
async function setupAccounts() {
  const store = new Map<string | undefined, StoredProgress>();
  const save = Promise.withResolvers<void>();
  const server = { status: "queued", saves: 0, inboxDeletes: 0 };
  const { globalLogic } = await setupGlobalUILogicTest({
    initialUser: userA,
    remote: {
      globalUI: {
        getSaveContentBulkImportProgressCache: async (userId?: string) =>
          structuredClone(store.get(userId) ?? null),
        setSaveContentBulkImportProgressCache: async (
          value: StoredProgress,
        ) => {
          store.set(value.userId, structuredClone(value));
        },
        clearSaveContentBulkImportProgressCache: async (userId?: string) => {
          store.delete(userId);
        },
      },
      pageInteractions: {
        saveContentEntityBatch: async () => {
          server.saves += 1;
          await save.promise;
          return {
            results: urls.map((_, index) => ({
              ok: true,
              queued: true,
              processingRequestId: `request-${index}`,
            })),
          };
        },
        getSaveContentBulkImportProgress: async (request: {
          processingRequestIds: string[];
        }) => ({
          items: request.processingRequestIds.map((processingRequestId) => {
            const index = Number(processingRequestId.split("-")[1]);
            return {
              processingRequestId,
              url: urls[index],
              status: server.status,
              ...(server.status === "succeeded"
                ? { contentEntityId: `page-${index}` }
                : {}),
            };
          }),
        }),
        getContentEntities: async (request: { contentIds: string[] }) =>
          request.contentIds.map((id) => ({
            id,
            type: "web",
            title: id,
            url: urls[Number(id.split("-")[1])],
            created_at: 1,
            updated_at: 1,
          })),
        deleteFailedUrlInboxEntryByNormalizedUrl: async () => {
          server.inboxDeletes += 1;
        },
      },
    },
  });
  const signIn = (user: typeof userA) => {
    globalLogic.acceptAuthenticatedUser(user);
    globalLogic.setUsageEntitlement({
      createdAt: 1,
      updatedAt: 1,
      status: "active",
      usageBalancePaygMicros: 5_000_000,
    });
    return globalLogic.hydrateSaveContentBulkImportProgressFromCache();
  };
  return {
    globalLogic,
    store,
    save,
    server,
    rows: () =>
      Object.values(globalLogic.state.pendingSearchEntries).map(
        (entry) => `${entry.url} ${entry.loadState}`,
      ),
    itemStates: () =>
      globalLogic.state.saveContentBulkImportProgress?.jobs.flatMap((job) =>
        job.items.map((item) => item.status),
      ) ?? [],
    signIn,
  };
}

it.each([{ reply: "before B signs in" }, { reply: "while B is signed in" }])(
  "hides an import of A from B and ends it after A returns, with the reply $reply",
  async ({ reply }) => {
    const test = await setupAccounts();
    const { globalLogic, server } = test;
    await test.signIn(userA);
    const importing = globalLogic.importDashboardUrls({ urls });
    await vi.waitFor(() => expect(server.saves).toBe(1));
    const running = urls.map((url) => `${url} running`);
    expect(test.rows()).toEqual(running);
    if (reply === "before B signs in") {
      test.save.resolve();
      await importing;
    }

    await test.signIn(userB);
    expect(test.rows()).toEqual([]);
    test.save.resolve();
    await importing;
    expect(test.rows()).toEqual([]);
    expect(test.itemStates()).toEqual([]);
    await vi.waitFor(() =>
      expect(
        test.store.get(userA.id)?.jobs[0]?.items.map((item) => item.status),
      ).toEqual(["queued", "queued"]),
    );
    expect(test.store.has(userB.id)).toBe(false);

    await test.signIn(userA);
    expect(test.rows()).toEqual(running);
    expect(test.itemStates()).toEqual(["queued", "queued"]);

    server.status = "succeeded";
    await globalLogic.hydrateSaveContentBulkImportProgressFromCache();
    await vi.waitFor(() => expect(server.inboxDeletes).toBe(2));
    await vi.waitFor(() => expect(test.store.has(userA.id)).toBe(false));
    expect(test.rows()).toEqual([]);
    expect(Object.keys(globalLogic.state.contentEntities)).toEqual([
      "page-0",
      "page-1",
    ]);
  },
);

it("drops the hidden rows of an import that another tab has finished", async () => {
  const test = await setupAccounts();
  await test.signIn(userA);
  test.save.resolve();
  await test.globalLogic.importDashboardUrls({ urls });
  await test.signIn(userB);
  await vi.waitFor(() => expect(test.store.has(userA.id)).toBe(true));
  test.store.delete(userA.id);

  await test.signIn(userA);

  expect(test.rows()).toEqual([]);
  expect(test.itemStates()).toEqual([]);
});

it("does not store an import again that another tab has finished", async () => {
  const test = await setupAccounts();
  test.store.set(userA.id, earlierImport);
  test.globalLogic.setUsageEntitlement({
    createdAt: 1,
    updatedAt: 1,
    status: "active",
    usageBalancePaygMicros: 5_000_000,
  });
  const importing = test.globalLogic.importDashboardUrls({ urls });
  await vi.waitFor(() => expect(test.server.saves).toBe(1));
  expect(test.store.get(userA.id)?.jobs.map((job) => job.id)).toEqual([
    "earlier",
  ]);

  test.store.delete(userA.id);
  test.save.resolve();
  await importing;

  await vi.waitFor(() =>
    expect(test.store.get(userA.id)?.jobs).toHaveLength(1),
  );
  expect(test.store.get(userA.id)?.jobs[0]?.id).not.toBe("earlier");
});
