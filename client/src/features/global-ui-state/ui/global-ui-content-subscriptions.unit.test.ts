// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  buildDemoSession,
  CAPTURED_SAVE_RECEIPT,
  DEMO_PAGE_ID,
  jsonResponse,
  setupSubscriptionApp,
} from "./test-fixtures/subscription-app-harness";

afterEach(() => {
  vi.useRealTimers();
});

it("rejoins once on restart and ignores the previous subscription failure", async () => {
  const pendingSession = Promise.withResolvers<never>();
  let sessionCalls = 0;
  const {
    globalLogic,
    activeChannels,
    removedChannels,
    capturedErrors,
    bgErrors,
    setGetSession,
  } = await setupSubscriptionApp({
    mode: "options",
    getSessionOverride: () => {
      sessionCalls += 1;
      // The first subscribeToContentChanges account lookup stays pending.
      if (sessionCalls === 1) return pendingSession.promise;
      return Promise.resolve(buildDemoSession());
    },
  });

  expect(activeChannels.size).toBe(0);
  await globalLogic.cleanup();
  setGetSession(undefined);
  vi.useFakeTimers();
  await globalLogic.initialize();
  pendingSession.reject(new Error("Previous subscription failed"));
  await vi.advanceTimersByTimeAsync(0);

  expect(activeChannels.size).toBe(1);
  expect(capturedErrors).not.toContainEqual(
    expect.objectContaining({
      options: expect.objectContaining({
        context: "content-changes:subscribe",
      }),
    }),
  );
  expect(bgErrors).toEqual([]);

  await globalLogic.cleanup();
  expect(activeChannels.size).toBe(0);
  expect(removedChannels).toHaveLength(1);
});

it("does not retry or report a failed status read after cleanup", async () => {
  const pendingStatus = Promise.withResolvers<Response>();
  const statusStarted = Promise.withResolvers<void>();
  const { globalLogic, capturedErrors, activeChannels, removedChannels } =
    await setupSubscriptionApp({
      mode: "content-script",
      onWaitStatus: () => {
        statusStarted.resolve();
        return pendingStatus.promise;
      },
    });

  await globalLogic.saveCurrentPage();
  expect(capturedErrors).toEqual([]);
  await statusStarted.promise;
  await globalLogic.cleanup();

  vi.useFakeTimers();
  pendingStatus.reject(new Error("Old status read failed"));
  await vi.advanceTimersByTimeAsync(0);

  expect(vi.getTimerCount()).toBe(0);
  expect(activeChannels.size).toBe(0);
  expect(removedChannels).toHaveLength(1);
  expect(capturedErrors).not.toContainEqual(
    expect.objectContaining({
      options: expect.objectContaining({
        context: "refresh-content-processing-after-save",
      }),
    }),
  );
});

it("ignores a superseded status failure and reports only the active job's channel error", async () => {
  const pendingStatus = Promise.withResolvers<Response>();
  const statusStarted = Promise.withResolvers<void>();
  const {
    globalLogic,
    coreModules,
    capturedErrors,
    events,
    channelHandles,
    getWaitStatusCount,
  } = await setupSubscriptionApp({
    mode: "content-script",
    onWaitStatus: (count) => {
      statusStarted.resolve();
      return count === 1 ? pendingStatus.promise : jsonResponse(null);
    },
  });

  await globalLogic.saveCurrentPage();
  await statusStarted.promise;
  const processingChannel = channelHandles.find((handle) =>
    handle.topic.startsWith("content-processing-request:"),
  );
  expect(processingChannel).toBeDefined();

  vi.useFakeTimers();
  processingChannel!.emitStatus("SUBSCRIBED");
  await vi.waitFor(() => {
    expect(getWaitStatusCount()).toBe(2);
  });

  pendingStatus.reject(new Error("Replaced read"));
  await vi.advanceTimersByTimeAsync(0);

  // Stale background events for another job or subscription are ignored.
  coreModules.pageInteractions.events.emitDetached({
    type: "contentProcessingRealtimeError",
    subscriptionId: crypto.randomUUID(),
    jobId: CAPTURED_SAVE_RECEIPT.processingRequestId,
    errorMessage: "stale subscription",
  });
  coreModules.pageInteractions.events.emitDetached({
    type: "contentProcessingRealtimeError",
    subscriptionId: "wrong-sub",
    jobId: crypto.randomUUID(),
    errorMessage: "stale job",
  });

  // Active channel failure goes through ContentProcessingRealtimeService.
  processingChannel!.emitStatus("CHANNEL_ERROR", new Error("channel closed"));
  await vi.advanceTimersByTimeAsync(500);

  expect(getWaitStatusCount()).toBe(2);
  expect(
    capturedErrors.filter(
      (event) =>
        event.type === "captureError" &&
        event.options?.context === "refresh-content-processing-after-save",
    ),
  ).toHaveLength(0);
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
  const entityLookupStarted = Promise.withResolvers<void>();
  const { globalLogic } = await setupSubscriptionApp({
    mode: "content-script",
    onContentEntities: () => entityLookupStarted.resolve(),
    onWaitStatus: () =>
      jsonResponse({
        request_id: CAPTURED_SAVE_RECEIPT.processingRequestId,
        current_stage: "fetch",
        overall_status: "failed",
        fetch_status: "failed",
        enrichment_status: "skipped",
        indexing_status: "skipped",
        auto_tagging_status: "failed",
        content_entity_id: DEMO_PAGE_ID,
        content_type: "web",
        last_error_stage: "fetch",
        last_error_message: "Fetch failed",
        updated_at: "2026-12-19T11:52:00.127Z",
      }),
  });

  vi.useFakeTimers();
  await globalLogic.saveCurrentPage();
  await entityLookupStarted.promise;
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBeGreaterThan(0);

  await globalLogic.cleanup();
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("shows one status toast across automatic retries and names auto-tagging rule failures", async () => {
  const { globalLogic, events, capturedErrors, getWaitStatusCount } =
    await setupSubscriptionApp({
      mode: "content-script",
      onAutoTaggingRules: () => Promise.reject(new Error("Rules unavailable")),
      onWaitStatus: () => Promise.reject(new Error("Status unavailable")),
    });

  vi.useFakeTimers();
  await globalLogic.saveCurrentPage();
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(1_000);
  await vi.advanceTimersByTimeAsync(2_000);

  expect(getWaitStatusCount()).toBe(3);
  const errorToasts = events.filter(
    (event): event is Extract<ExtUIEvent, { type: "showError" }> =>
      event.type === "showError",
  );
  expect(errorToasts.map((event) => event.message).sort()).toEqual([
    "Could not load auto-tagging rules.",
    "Could not load updates for the saved page.",
  ]);
  expect(
    capturedErrors.filter(
      (event) =>
        event.type === "captureError" &&
        event.options?.context === "refresh-content-processing-after-save",
    ),
  ).toHaveLength(3);
});
