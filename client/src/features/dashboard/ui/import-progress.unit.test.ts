// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import youtubeVideoFixture from "@/features/testing/fixtures/content-types/youtube-video.json";
import steveJobsVideoFixture from "@/features/testing/fixtures/content-types/youtube-video-steve-jobs-boCM-3W6-Sk.json";
import { buildDashboardImportProgress } from "../utils/import-progress-model";
import { DashboardActionBarLogic } from "./dashboard-action-bar-logic";
import {
  cachedBulkProgress,
  kindleRunning,
  kindleSuccess,
  localUser,
  makeBulkProgress,
  prodUser,
  settleDeferred,
  videoA,
  videoB,
  waitForState,
} from "./test-import-progress";
import { setupImportProgressTest } from "./test-import-progress-setup";

describe("DashboardActionBarLogic Kindle import progress read & listener", () => {
  it.each([
    { label: "resolves late", outcome: "resolve" },
    { label: "rejects late", outcome: "reject" },
  ] as const)(
    "releases kindleImport listener on close and ignores in-flight status read when it $label",
    async ({ outcome }) => {
      const ctx = await setupImportProgressTest({
        initialUser: localUser,
      });
      await ctx.actionBar.initialize();
      const read = await ctx.kindleReads.next();
      expect(ctx.actionBar.state.kindleImportStatusState).toBe("running");

      await ctx.actionBar.cleanup();
      await ctx.kindleImportEvents.emit({
        type: "statusChanged",
        state: kindleSuccess,
      });
      expect(ctx.actionBar.state.isKindleImportConfigured).toBe(false);
      expect(ctx.actionBar.state.kindleImportMarketplaceDomain).toBeNull();

      await settleDeferred(
        read,
        outcome,
        kindleRunning,
        "Kindle status read failed after close",
      );
      expect(ctx.actionBar.state.isKindleImportConfigured).toBe(false);
      expect(ctx.actionBar.state.kindleImportStatusError).toBeNull();
      ctx.expectNoErrors();
    },
  );

  it("restarts cleanly after cleanup and supersedes stale status reads on user switch", async () => {
    const ctx = await setupImportProgressTest({ initialUser: localUser });
    await ctx.actionBar.initialize();
    const preCleanup = await ctx.kindleReads.next();

    await ctx.actionBar.cleanup();
    await ctx.actionBar.initialize();
    const restarted = await ctx.kindleReads.next();

    await settleDeferred(
      preCleanup,
      "reject",
      kindleRunning,
      "Stale pre-cleanup Kindle status",
    );
    expect(ctx.actionBar.state.kindleImportStatusState).toBe("running");
    expect(ctx.capturedErrors).toEqual([]);

    ctx.globalLogic.acceptAuthenticatedUser(prodUser);
    ctx.actionBar.receiveInputs({
      events: ctx.globalLogic.events,
      uiCapabilities: ctx.uiCapabilities,
      userId: prodUser.id,
    });
    const switched = await ctx.kindleReads.next();

    await settleDeferred(restarted, "resolve", kindleRunning, "Unused");
    expect(ctx.actionBar.state.kindleImportMarketplaceDomain).toBeNull();

    switched.resolve(kindleSuccess);
    await waitForState(
      ctx.actionBar,
      (s) => s.kindleImportStatusState === "success",
    );
    expect(ctx.actionBar.state).toMatchObject({
      isKindleImportConfigured: true,
      kindleImportMarketplaceDomain: "amazon.co.uk",
      kindleImportSyncsPerDay: 8,
    });
    ctx.expectNoErrors();
  });

  it("captures active Kindle status read failures while open", async () => {
    const ctx = await setupImportProgressTest({ initialUser: localUser });
    await ctx.actionBar.initialize();
    const read = await ctx.kindleReads.next();

    const statusError = new Error("Could not reach Kindle status store");
    read.reject(statusError);
    await waitForState(
      ctx.actionBar,
      (s) => s.kindleImportStatusState === "error",
    );
    expect(ctx.actionBar.state.kindleImportStatusError).toBe(
      "Could not reach Kindle status store",
    );
    expect(ctx.capturedErrors).toEqual([
      {
        type: "captureError",
        error: statusError,
        options: {
          context: "Failed to read the Kindle import status",
          errorClass: "yellow",
        },
      },
    ]);
  });
});

describe("DashboardActionBarLogic Kindle import status read", () => {
  it("reads the status of a user once, also after a restart", async () => {
    const ctx = await setupImportProgressTest({ initialUser: localUser });
    await ctx.actionBar.initialize();
    (await ctx.kindleReads.next()).resolve(kindleSuccess);
    await waitForState(
      ctx.actionBar,
      (s) => s.kindleImportStatusState === "success",
    );

    await ctx.actionBar.cleanup();
    await ctx.actionBar.initialize();

    expect(ctx.kindleReads.items).toHaveLength(1);
    expect(ctx.actionBar.state.kindleImportMarketplaceDomain).toBe(
      "amazon.co.uk",
    );
  });

  it("shows a background status that arrives during the read instead of the read", async () => {
    const ctx = await setupImportProgressTest({ initialUser: localUser });
    await ctx.actionBar.initialize();
    const read = await ctx.kindleReads.next();

    await ctx.kindleImportEvents.emit({
      type: "statusChanged",
      state: kindleSuccess,
    });
    expect(ctx.actionBar.state.kindleImportStatusState).toBe("pristine");
    await settleDeferred(read, "resolve", kindleRunning, "Unused");

    expect(ctx.actionBar.state).toMatchObject({
      kindleImportStatusState: "pristine",
      isKindleImportSyncing: false,
      kindleImportMarketplaceDomain: "amazon.co.uk",
    });
    ctx.expectNoErrors();
  });

  it("shows the Kindle settings of the profile without a status read", async () => {
    const user = structuredClone(localUser);
    user.settings = {
      ...user.settings,
      kindleImport: { config: kindleSuccess.settings! },
    } as typeof user.settings;
    const ctx = await setupImportProgressTest({ initialUser: user });
    await ctx.actionBar.initialize();

    expect(ctx.kindleReads.items).toHaveLength(0);
    expect(ctx.actionBar.state).toMatchObject({
      kindleImportStatusState: "pristine",
      isKindleImportConfigured: true,
      kindleImportMarketplaceDomain: "amazon.co.uk",
    });
  });
});

describe("BaseGlobalUILogic bulk import progress reads", () => {
  it.each([
    { label: "resolves late", outcome: "resolve" },
    { label: "rejects late", outcome: "reject" },
  ] as const)(
    "releases hydration on close without discarding saved progress or duplicating writes when read $label",
    async ({ outcome }) => {
      const ctx = await setupImportProgressTest({
        initialUser: localUser,
        initialCachedProgress: cachedBulkProgress,
      });
      const hydratePromise = ctx.hydrate();
      const progressRead = await ctx.bulkReads.next();
      expect(progressRead.arg.processingRequestIds).toEqual([
        videoA.requestId,
        videoB.requestId,
      ]);

      await ctx.globalLogic.cleanup();
      await expect(hydratePromise).resolves.toBeUndefined();
      expect(ctx.cacheClears.items).toHaveLength(0);
      expect(ctx.getCache()).toEqual(cachedBulkProgress);

      await settleDeferred(
        progressRead,
        outcome,
        makeBulkProgress("running"),
        "Bulk progress read failed after close",
      );
      expect(ctx.entityReads.items).toHaveLength(0);
      expect(ctx.inboxDeletes.items).toHaveLength(0);
      expect(ctx.getCache()).toEqual(cachedBulkProgress);
      ctx.expectNoErrors();
    },
  );

  it("cancels in-flight entity read on close and completes once after restart without duplicate inbox deletes", async () => {
    const ctx = await setupImportProgressTest({
      initialUser: localUser,
      initialCachedProgress: cachedBulkProgress,
    });
    const firstHydrate = ctx.hydrate();
    (await ctx.bulkReads.next()).resolve(makeBulkProgress("running"));
    const firstEntity = await ctx.entityReads.next();
    expect(firstEntity.arg.contentIds).toEqual([videoA.contentId]);

    await ctx.globalLogic.cleanup();
    await expect(firstHydrate).resolves.toBeUndefined();
    expect(ctx.cacheClears.items).toHaveLength(0);
    expect(ctx.inboxDeletes.items).toHaveLength(0);

    await ctx.globalLogic.initialize();
    const secondHydrate = ctx.hydrate();
    const secondProgress = await ctx.bulkReads.next();

    await settleDeferred(firstEntity, "resolve", [videoA.entity], "Unused");
    expect(ctx.inboxDeletes.items).toHaveLength(0);

    secondProgress.resolve(makeBulkProgress("succeeded"));
    const secondEntity = await ctx.entityReads.next();
    expect(secondEntity.arg.contentIds).toEqual([
      videoA.contentId,
      videoB.contentId,
    ]);

    secondEntity.resolve([videoA.entity, videoB.entity]);
    await expect(secondHydrate).resolves.toBeUndefined();
    await ctx.cacheClears.next();

    expect(ctx.inboxDeletes.items).toHaveLength(2);
    expect(
      ctx.globalLogic.state.contentEntities[videoA.contentId],
    ).toMatchObject({ title: youtubeVideoFixture.videoInfo.title });
    expect(
      ctx.globalLogic.state.contentEntities[videoB.contentId],
    ).toMatchObject({ title: steveJobsVideoFixture.videoInfo.title });
    expect(ctx.getCache()).toBeNull();
    ctx.expectNoErrors();
  });

  it("lets an already-started inbox clear write finish across close without duplicating it after restart", async () => {
    const ctx = await setupImportProgressTest({
      initialUser: localUser,
      initialCachedProgress: cachedBulkProgress,
      deferInboxDeletes: true,
    });
    const firstHydrate = ctx.hydrate();
    (await ctx.bulkReads.next()).resolve(makeBulkProgress("running"));
    (await ctx.entityReads.next()).resolve([videoA.entity]);
    const inboxDelete = await ctx.inboxDeletes.next();

    await ctx.globalLogic.cleanup();
    inboxDelete.resolve();
    await expect(firstHydrate).resolves.toBeUndefined();

    await ctx.globalLogic.initialize();
    const secondHydrate = ctx.hydrate();
    (await ctx.bulkReads.next()).resolve(makeBulkProgress("running"));
    (await ctx.entityReads.next()).resolve([videoA.entity]);
    await expect(secondHydrate).resolves.toBeUndefined();

    expect(ctx.inboxDeletes.items).toHaveLength(1);
    const restored = ctx
      .bulkJob()
      ?.items.find((i) => i.processingRequestId === videoA.requestId);
    expect(restored?.entityFetched).toBe(true);
    ctx.expectNoErrors();
  });

  it("reports active bulk progress hydration failures while keeping saved progress for retries", async () => {
    const ctx = await setupImportProgressTest({
      initialUser: localUser,
      initialCachedProgress: cachedBulkProgress,
    });
    const hydratePromise = ctx.hydrate();
    const firstRead = await ctx.bulkReads.next();

    const progressError = new Error("Bulk import progress query failed");
    firstRead.reject(progressError);
    await expect(hydratePromise).resolves.toBeUndefined();

    expect(ctx.globalLogic.state).toMatchObject({
      restoreSaveContentBulkImportProgressState: "error",
      restoreSaveContentBulkImportProgressError:
        "Bulk import progress query failed",
    });
    expect(ctx.capturedErrors).toEqual([
      {
        type: "captureError",
        error: progressError,
        options: {
          context: "restore-bulk-import-progress",
          errorClass: "yellow",
        },
      },
    ]);
    expect(ctx.logger.entries).toHaveLength(1);
    expect(ctx.cacheClears.items).toHaveLength(0);
    expect(ctx.getCache()).toEqual(cachedBulkProgress);

    const retryRead = await ctx.bulkReads.next();
    expect(ctx.bulkJob()?.pollState).toBe("running");

    retryRead.reject(progressError);
    await waitForState(
      ctx.globalLogic,
      () => ctx.bulkJob()?.pollState === "error",
    );
    expect(ctx.bulkJob()?.errorMessage).toBe(
      "Bulk import progress query failed",
    );
  });
});

it("leaves another account's import checkpoint untouched", async () => {
  const checkpoint = { ...cachedBulkProgress, userId: localUser.id };
  const ctx = await setupImportProgressTest({
    initialUser: prodUser,
    initialCachedProgress: checkpoint,
  });
  const hydration = ctx.hydrate();
  await Promise.race([hydration, ctx.bulkReads.next()]);
  expect(ctx.bulkJob()).toBeUndefined();
  expect(ctx.bulkReads.items).toHaveLength(0);
  expect(ctx.getCache()).toEqual(checkpoint);
});

it("discards a bulk status result after an account switch", async () => {
  const checkpoint = { ...cachedBulkProgress, userId: localUser.id };
  const ctx = await setupImportProgressTest({
    initialUser: localUser,
    initialCachedProgress: checkpoint,
  });
  const hydration = ctx.hydrate();
  const read = await ctx.bulkReads.next();
  ctx.globalLogic.acceptAuthenticatedUser(prodUser);
  await settleDeferred(
    read,
    "resolve",
    makeBulkProgress("succeeded"),
    "Unused",
  );
  expect(ctx.entityReads.items).toHaveLength(0);
  await hydration;
  expect(ctx.getCache()).toEqual(checkpoint);
  expect(ctx.inboxDeletes.items).toHaveLength(0);
});

it.each([{ reopens: "during" }, { reopens: "after" }])(
  "ends an import when the action bar closes in the inbox delete and reopens $reopens it",
  async ({ reopens }) => {
    const ctx = await setupImportProgressTest({
      initialUser: localUser,
      initialCachedProgress: { ...cachedBulkProgress, userId: localUser.id },
      deferInboxDeletes: true,
    });
    await ctx.actionBar.initialize();
    (await ctx.bulkReads.next()).resolve(makeBulkProgress("succeeded"));
    (await ctx.entityReads.next()).resolve([videoA.entity, videoB.entity]);
    const deletes = [
      await ctx.inboxDeletes.next(),
      await ctx.inboxDeletes.next(),
    ];
    await ctx.actionBar.cleanup();
    if (reopens === "during") await ctx.actionBar.initialize();
    for (const inboxDelete of deletes) inboxDelete.resolve();
    await expect.poll(ctx.getCache).toBeNull();
    if (reopens === "after") await ctx.actionBar.initialize();

    const pressAdd = () =>
      ctx.actionBar.triggerAddContentButton(
        buildDashboardImportProgress({
          bulkProgress: ctx.globalLogic.state.saveContentBulkImportProgress,
        }),
      );
    pressAdd();
    expect(ctx.globalLogic.state.saveContentBulkImportProgress).toBeNull();
    pressAdd();
    expect(ctx.actionBar.state.isAddContentMenuOpen).toBe(true);
    expect(ctx.inboxDeletes.items).toHaveLength(2);
    ctx.expectNoErrors();
  },
);

it("ends a missing import when the person opens its list during the status read", async () => {
  const ctx = await setupImportProgressTest({
    initialUser: localUser,
    initialCachedProgress: { ...cachedBulkProgress, userId: localUser.id },
  });
  const hydration = ctx.hydrate();
  const read = await ctx.bulkReads.next();
  ctx.globalLogic.toggleSaveContentBulkImportFailures();
  read.resolve({ items: [] });
  await hydration;

  expect(ctx.bulkJob()?.items.map((item) => item.status)).toEqual([
    "failed",
    "failed",
  ]);
  expect(ctx.bulkJob()?.isExpanded).toBe(true);
});

it("does not repeat an inbox delete when the person switches accounts and back during it", async () => {
  const ctx = await setupImportProgressTest({
    initialUser: localUser,
    initialCachedProgress: { ...cachedBulkProgress, userId: localUser.id },
    deferInboxDeletes: true,
  });
  const first = ctx.hydrate();
  (await ctx.bulkReads.next()).resolve(makeBulkProgress("succeeded"));
  (await ctx.entityReads.next()).resolve([videoA.entity, videoB.entity]);
  const deletes = [
    await ctx.inboxDeletes.next(),
    await ctx.inboxDeletes.next(),
  ];
  ctx.globalLogic.acceptAuthenticatedUser(prodUser);
  await ctx.hydrate();
  ctx.globalLogic.acceptAuthenticatedUser(localUser);
  const second = ctx.hydrate();
  const secondRead = await ctx.bulkReads.next();
  for (const inboxDelete of deletes) inboxDelete.resolve();
  await first;
  secondRead.resolve(makeBulkProgress("succeeded"));
  await second;

  await expect.poll(ctx.getCache).toBeNull();
  expect(ctx.bulkJob()?.items.every((item) => item.entityFetched)).toBe(true);
  expect(ctx.inboxDeletes.items).toHaveLength(2);
  ctx.expectNoErrors();
});

it("ends an import after a sign-out during a poll and a new sign-in", async () => {
  const ctx = await setupImportProgressTest({
    initialUser: localUser,
    initialCachedProgress: { ...cachedBulkProgress, userId: localUser.id },
  });
  const reply = (status: "running" | "failed") => ({
    items: [videoA, videoB].map((video) => ({
      processingRequestId: video.requestId,
      url: video.url,
      status,
    })),
  });
  await ctx.actionBar.initialize();
  (await ctx.bulkReads.next()).resolve(reply("running"));
  const poll = await ctx.bulkReads.next();
  await ctx.actionBar.cleanup();
  ctx.globalLogic.clearWebsiteAuthentication();
  poll.resolve(reply("running"));
  // The reply arrives while nobody is signed in.
  await new Promise((resolve) => setTimeout(resolve));

  ctx.globalLogic.acceptAuthenticatedUser(localUser);
  await ctx.actionBar.initialize();
  (await ctx.bulkReads.next()).resolve(reply("running"));
  (await ctx.bulkReads.next()).resolve(reply("failed"));

  await waitForState(
    ctx.globalLogic,
    () => ctx.bulkJob()?.items.every((i) => i.status === "failed") === true,
  );
  ctx.expectNoErrors();
});

it("lets the next account sync Kindle when its status read fails", async () => {
  const ctx = await setupImportProgressTest({ initialUser: localUser });
  const syncs: PromiseWithResolvers<string | undefined>[] = [];
  const uiCapabilities = {
    ...ctx.uiCapabilities,
    kindleImport: {
      ...ctx.uiCapabilities.kindleImport,
      forceSync: () => {
        const sync = Promise.withResolvers<string | undefined>();
        syncs.push(sync);
        return sync.promise;
      },
    },
  };
  const { events } = ctx.globalLogic;
  ctx.actionBar.receiveInputs({ events, uiCapabilities, userId: localUser.id });
  await ctx.actionBar.initialize();
  (await ctx.kindleReads.next()).resolve(kindleSuccess);
  ctx.actionBar.manualSyncKindleImport();

  ctx.globalLogic.acceptAuthenticatedUser(prodUser);
  ctx.actionBar.receiveInputs({ events, uiCapabilities, userId: prodUser.id });
  (await ctx.kindleReads.next()).reject(new Error("Offline"));
  await waitForState(
    ctx.actionBar,
    (s) => s.kindleImportStatusState === "error",
  );
  expect(ctx.actionBar.state.isKindleImportSyncing).toBe(false);

  // The request of the first account still runs, so this press starts nothing.
  ctx.actionBar.manualSyncKindleImport();
  expect(ctx.actionBar.state.isKindleImportSyncing).toBe(false);
  syncs[0]?.reject(new Error("Extension did not answer"));
  await waitForState(
    ctx.actionBar,
    (s) => s.requestKindleImportSyncState === "error",
  );
  ctx.actionBar.manualSyncKindleImport();
  expect(syncs).toHaveLength(2);
  expect(ctx.actionBar.state.isKindleImportSyncing).toBe(true);
});
