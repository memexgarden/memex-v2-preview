// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type {
  GetSaveContentBulkImportProgressInput,
  GetSaveContentBulkImportProgressOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { UserDoc } from "@app/common/features/users/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import type { GlobalUICachedBulkImportProgressState } from "@/features/global-ui-state/storage/types";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import type {
  KindleImportBackgroundEvent,
  KindleImportBackgroundState,
} from "@/features/kindle-import/logic/types";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import youtubeVideoFixture from "@/features/testing/fixtures/content-types/youtube-video.json";
import steveJobsVideoFixture from "@/features/testing/fixtures/content-types/youtube-video-steve-jobs-boCM-3W6-Sk.json";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { DashboardActionBarLogic } from "./dashboard-action-bar-logic";
import {
  cachedBulkProgress,
  createDeferredRpc,
  createQueue,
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

class TestGlobalUILogic extends OptionsScriptGlobalUILogic {
  protected async onInitialize(): Promise<void> {}
}

async function setupImportProgressTest(options?: {
  initialUser?: UserDoc;
  initialCachedProgress?: GlobalUICachedBulkImportProgressState | null;
  deferInboxDeletes?: boolean;
}) {
  const kindleReads = createDeferredRpc<void, KindleImportBackgroundState>();
  const bulkReads = createDeferredRpc<
    GetSaveContentBulkImportProgressInput,
    GetSaveContentBulkImportProgressOutput
  >();
  const entityReads = createDeferredRpc<
    { contentIds: string[] },
    ContentEntity[]
  >();
  const inboxDeletes = createDeferredRpc<{ normalizedUrl: string }, void>(
    options?.deferInboxDeletes ? undefined : () => undefined,
  );
  const cacheClears = createQueue<void>();
  const capturedErrors: ErrorHandlingBackgroundEvent[] = [];
  const errorHandlingEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorHandlingEvents.listen((event) => {
    capturedErrors.push(event);
  });
  const kindleImportEvents = new EventEmitter<KindleImportBackgroundEvent>();

  let storedCache: unknown =
    options?.initialCachedProgress !== undefined
      ? structuredClone(options.initialCachedProgress)
      : null;
  const clearCache = async (): Promise<void> => {
    storedCache = null;
    cacheClears.push(undefined);
  };

  const getSaveContentBulkImportProgress: PageInteractionsBackgroundRemoteInterface["getSaveContentBulkImportProgress"] =
    bulkReads.call;
  const getContentEntities: PageInteractionsBackgroundRemoteInterface["getContentEntities"] =
    entityReads.call;
  const deleteInbox: PageInteractionsBackgroundRemoteInterface["deleteFailedUrlInboxEntryByNormalizedUrl"] =
    inboxDeletes.call;

  const rpcTransport = new DirectRpcTransport();
  const disposeRpcServer = createRpcServer(rpcTransport, {
    errorHandling: { events: errorHandlingEvents, remoteInterface: {} },
    onboarding: {
      events: new EventEmitter<unknown>(),
      remoteInterface: {},
    },
    kindleImport: {
      events: kindleImportEvents,
      remoteInterface: { getStatus: () => kindleReads.call(undefined) },
    },
    globalUI: {
      events: new EventEmitter<unknown>(),
      remoteInterface: {
        getSaveContentBulkImportProgressCache: async () =>
          structuredClone(storedCache),
        setSaveContentBulkImportProgressCache: async (
          value: GlobalUICachedBulkImportProgressState,
        ) => {
          storedCache = structuredClone(value);
        },
        clearSaveContentBulkImportProgressCache: clearCache,
      },
    },
    pageInteractions: {
      events: new EventEmitter<unknown>(),
      remoteInterface: {
        getSaveContentBulkImportProgress,
        getContentEntities,
        deleteFailedUrlInboxEntryByNormalizedUrl: deleteInbox,
      },
    },
  });

  const bgModules: BackgroundModuleRemoteInterfaces =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);
  const runtimeConfig = createAppRuntimeConfig();
  const logger = new MemoryLoggerService();
  const services = {
    ...setupContentScriptTestServices({
      webExtAPIs: setupMockChrome({
        tabId: 1,
        baseUrl: runtimeConfig.publicOrigin,
      }),
      window,
      document,
      runtimeConfig,
      bgModules,
    }),
    logger,
  };
  const globalLogic = new TestGlobalUILogic({
    services,
    bgModules,
    rpcTransport,
    createPluginFactories: createGlobalUIPluginFactories,
    initialInputs: {
      closeTab: () => {},
      disableSystemThemeDetection: true,
      skipStoredThemePreferenceRead: true,
    },
  });
  if (options?.initialUser) {
    globalLogic.acceptAuthenticatedUser(options.initialUser);
  }
  await globalLogic.initialize();

  const uiCapabilities = createAppUICapabilities();
  const actionBar = new DashboardActionBarLogic({
    services,
    globalLogic,
    bgModules,
    initialInputs: {
      events: globalLogic.events,
      uiCapabilities,
      userId: options?.initialUser?.id,
    },
  });

  onTestFinished(async () => {
    await actionBar.cleanup();
    await globalLogic.cleanup();
    disposeRpcServer();
    rpcTransport.destroy();
  });

  return {
    actionBar,
    globalLogic,
    uiCapabilities,
    kindleImportEvents,
    kindleReads: kindleReads.queue,
    bulkReads: bulkReads.queue,
    entityReads: entityReads.queue,
    inboxDeletes: inboxDeletes.queue,
    cacheClears,
    capturedErrors,
    logger,
    hydrate: () => globalLogic.hydrateSaveContentBulkImportProgressFromCache(),
    bulkJob: () => globalLogic.state.saveContentBulkImportProgress?.jobs[0],
    getCache: () => storedCache,
    expectNoErrors: () => {
      expect(capturedErrors).toEqual([]);
      expect(logger.entries).toEqual([]);
    },
  };
}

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
