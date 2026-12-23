// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import {
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
  setupLoadedGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

afterEach(() => {
  vi.useRealTimers();
});

it("rejoins once on restart and ignores the previous subscription failure", async () => {
  const pending = Promise.withResolvers<void>();
  vi.useFakeTimers();
  const joined: string[] = [];
  const left: string[] = [];
  const { globalLogic, capturedErrors } = await setupLoadedGlobalUILogicTest({
    remote: {
      pageInteractions: {
        subscribeToContentChanges: ({
          subscriptionId,
        }: {
          subscriptionId: string;
        }) => {
          joined.push(subscriptionId);
          return joined.length === 1 ? pending.promise : Promise.resolve();
        },
        unsubscribeFromContentChanges: async ({
          subscriptionId,
        }: {
          subscriptionId: string;
        }) => {
          left.push(subscriptionId);
        },
      },
    },
  });
  expect(joined).toHaveLength(1);
  await globalLogic.cleanup();
  expect(left).toEqual(joined);
  globalLogic.runInitialLoad = true;
  await globalLogic.initialize();
  pending.reject(new Error("Previous subscription failed"));
  await vi.advanceTimersByTimeAsync(0);
  expect(new Set(joined).size).toBe(2);
  expect(capturedErrors).not.toContainEqual(
    expect.objectContaining({
      options: expect.objectContaining({
        context: "content-changes:subscribe",
      }),
    }),
  );
  await globalLogic.cleanup();
  expect(left).toEqual(joined);
});

it("does not retry or report a failed status read after cleanup", async () => {
  const pending = Promise.withResolvers<never>();
  const started = Promise.withResolvers<void>();
  const { globalLogic, capturedErrors } = await setupGlobalUILogicTest({
    remote: {
      pageInteractions: {
        getAutoTaggingRules: async () => [],
        saveContentEntity: async () => ({
          processingRequestId: crypto.randomUUID(),
        }),
        subscribeToContentProcessingRealtime: async () => {},
        unsubscribeFromContentProcessingRealtime: async () => {},
        getContentProcessingJobStatus: () => {
          started.resolve();
          return pending.promise;
        },
      },
    },
  });
  await globalLogic.saveUnsavedContentEntity({
    ...buildPageEntity(crypto.randomUUID()),
    unsaved: true,
  });
  await started.promise;
  await globalLogic.cleanup();
  vi.useFakeTimers();
  pending.reject(new Error("Old status read failed"));
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(0);
  expect(capturedErrors).not.toContainEqual(
    expect.objectContaining({
      options: expect.objectContaining({
        context: "refresh-content-processing-after-save",
      }),
    }),
  );
});

it("ignores a superseded status failure and reports only the active job's channel error", async () => {
  const pending = Promise.withResolvers<never>();
  const jobId = crypto.randomUUID();
  const page = buildPageEntity(crypto.randomUUID());
  const started = Promise.withResolvers<void>();
  let subscriptionId = "";
  let reads = 0;
  const { globalLogic, capturedErrors, emitters, events } =
    await setupLoadedGlobalUILogicTest({
      remote: {
        pageInteractions: {
          getAutoTaggingRules: async () => [],
          saveContentEntity: async () => ({ processingRequestId: jobId }),
          subscribeToContentProcessingRealtime: async (params: {
            subscriptionId: string;
          }) => {
            subscriptionId = params.subscriptionId;
          },
          unsubscribeFromContentProcessingRealtime: async () => {},
          getContentProcessingJobStatus: async () => {
            started.resolve();
            return ++reads === 1 ? pending.promise : null;
          },
        },
      },
    });
  await globalLogic.saveUnsavedContentEntity({ ...page, unsaved: true });
  await started.promise;
  vi.useFakeTimers();
  await emitters.pageInteractions.emit({
    type: "contentProcessingRealtimeReady",
    subscriptionId,
    jobId,
  });
  expect(reads).toBe(2);
  pending.reject(new Error("Replaced read"));
  const failure = {
    type: "contentProcessingRealtimeError",
    subscriptionId,
    jobId,
    errorMessage: "channel closed",
  };
  await emitters.pageInteractions.emit({
    ...failure,
    jobId: crypto.randomUUID(),
  });
  await emitters.pageInteractions.emit({
    ...failure,
    subscriptionId: crypto.randomUUID(),
  });
  await emitters.pageInteractions.emit(failure);
  await vi.advanceTimersByTimeAsync(1000);
  expect(reads).toBe(2);
  expect(
    capturedErrors.filter(
      (event) =>
        event.type === "captureError" &&
        event.options?.context === "content-processing-realtime",
    ),
  ).toHaveLength(1);
  expect(events.filter((event) => event.type === "showError")).toHaveLength(1);
});

it("cancels auto-tagging backoff after a terminal status on cleanup", async () => {
  const jobId = crypto.randomUUID();
  const { globalLogic } = await setupGlobalUILogicTest({
    initialUser: buildTestUser(),
    remote: {
      pageInteractions: {
        subscribeToContentChanges: async () => {},
        unsubscribeFromContentChanges: async () => {},
        subscribeToContentProcessingRealtime: async () => {},
        unsubscribeFromContentProcessingRealtime: async () => {},
        getAutoTaggingRules: async () => [],
        saveContentEntity: async () => ({ processingRequestId: jobId }),
        getContentProcessingJobStatus: async () => ({
          jobId,
          overallStatus: "failed",
          fetchStatus: "failed",
          autoTaggingStatus: "failed",
        }),
        getContentEntities: async () => [],
      },
    },
  });
  vi.useFakeTimers();
  await globalLogic.saveUnsavedContentEntity({
    ...buildPageEntity(crypto.randomUUID()),
    unsaved: true,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  await globalLogic.cleanup();
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(0);
});
