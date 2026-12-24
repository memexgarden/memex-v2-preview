import { afterEach, expect, it, vi } from "vitest";
import { setupSharedReadApp } from "./test-fixtures/shared-read-app";
import {
  connectRealtime,
  setupSubscriptionApp,
} from "./test-fixtures/subscription-app-harness";

const STATUS = "get_content_processing_wait_status";
const REFRESH = "refresh-content-processing-after-save";

type SubscriptionApp = Awaited<ReturnType<typeof setupSubscriptionApp>>;

const errorsOf = (
  { capturedErrors }: Pick<SubscriptionApp, "capturedErrors">,
  context: string,
) =>
  capturedErrors.filter(
    (event) =>
      event.type === "captureError" && event.options?.context === context,
  );
const useFakeTimers = () =>
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

afterEach(() => {
  vi.useRealTimers();
});

it("rejoins once on restart and ignores the previous subscription failure", async () => {
  const app = await setupSharedReadApp();
  const { globalLogic, services } = app;
  const { channels, openChannels } = connectRealtime(app);
  await globalLogic.cleanup();
  globalLogic.runInitialLoad = true;
  const subscribe = vi.spyOn(
    app.modules.pageInteractions.remoteInterface,
    "subscribeToContentChanges",
  );
  // The account lookup of the first subscription stays pending.
  const lookup = Promise.withResolvers<never>();
  const held = Promise.withResolvers<void>();
  const { getCurrentUser } = services.auth;
  services.auth.getCurrentUser = () => {
    if (subscribe.mock.calls.length !== 1) return getCurrentUser();
    services.auth.getCurrentUser = getCurrentUser;
    held.resolve();
    return lookup.promise;
  };
  await globalLogic.initialize();
  await held.promise;
  expect(channels).toEqual([]);

  await globalLogic.cleanup();
  await globalLogic.initialize();
  await expect.poll(openChannels).toHaveLength(1);
  lookup.reject(new Error("Previous subscription failed"));
  await expect(lookup.promise).rejects.toThrow();
  await new Promise((resolve) => setTimeout(resolve));

  expect(openChannels()).toHaveLength(1);
  expect(errorsOf(app, "content-changes:subscribe")).toEqual([]);
  expect(services.errorHandling).toMatchObject({ errors: [] });

  await globalLogic.cleanup();
  await expect.poll(openChannels).toEqual([]);
  expect(channels).toHaveLength(1);
}, 30000);

it("does not retry or report a failed status read after cleanup", async () => {
  const app = await setupSubscriptionApp();
  await app.logic.initialize();
  const status = app.holdNext(STATUS);
  await app.logic.saveCurrentPage();
  await status.reached;
  expect((await app.processingChannel()).isOpen).toBe(true);
  expect(app.capturedErrors).toEqual([]);
  await app.logic.cleanup();

  useFakeTimers();
  status.fail(new Error("Old status read failed"));
  await vi.advanceTimersByTimeAsync(5_000);

  expect(vi.getTimerCount()).toBe(0);
  expect(app.requestsTo(STATUS)).toBe(1);
  expect(app.openChannels()).toEqual([]);
  expect(errorsOf(app, REFRESH)).toEqual([]);
}, 30000);

it("ignores a superseded status failure and reports only the active job's channel error", async () => {
  const app = await setupSubscriptionApp();
  await app.logic.initialize();
  const status = app.holdNext(STATUS);
  await app.logic.saveCurrentPage();
  await status.reached;
  const channel = await app.processingChannel();

  useFakeTimers();
  channel.emitStatus("SUBSCRIBED");
  await expect.poll(() => app.requestsTo(STATUS)).toBe(2);
  status.fail(new Error("Replaced read"));
  await vi.advanceTimersByTimeAsync(0);

  // The errors of another job or subscription do not belong to this page.
  const { events } = app.modules.pageInteractions;
  const [, jobId] = channel.topic.split(":");
  events.emitDetached({
    type: "contentProcessingRealtimeError",
    subscriptionId: crypto.randomUUID(),
    jobId,
    errorMessage: "stale subscription",
  });
  events.emitDetached({
    type: "contentProcessingRealtimeError",
    subscriptionId: "wrong-sub",
    jobId: crypto.randomUUID(),
    errorMessage: "stale job",
  });

  channel.emitStatus("CHANNEL_ERROR", new Error("channel closed"));
  await vi.advanceTimersByTimeAsync(500);

  expect(app.requestsTo(STATUS)).toBe(2);
  expect(errorsOf(app, REFRESH)).toEqual([]);
  expect(errorsOf(app, "content-processing-realtime")).toHaveLength(1);
  expect(app.eventsOfType("showError")).toHaveLength(1);
}, 30000);

it("cancels auto-tagging backoff after a terminal status on cleanup", async () => {
  const app = await setupSubscriptionApp({ fetchFails: true });
  await app.logic.initialize();
  const entityReads = () => app.requestsTo("get_content_entities");
  const before = entityReads();
  useFakeTimers();
  await app.logic.saveCurrentPage();
  // The page is not in the database, so a second read waits for its time.
  await expect.poll(entityReads).toBe(before + 1);
  await expect.poll(() => vi.getTimerCount()).toBeGreaterThan(0);

  await app.logic.cleanup();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(vi.getTimerCount()).toBe(0);
  expect(entityReads()).toBe(before + 1);
}, 30000);

it("shows one status toast across automatic retries and names auto-tagging rule failures", async () => {
  const app = await setupSubscriptionApp();
  await app.logic.initialize();
  const failed = app.breakConnection(["user_auto_tagging_rules", STATUS]);
  const errors = () => errorsOf(app, REFRESH).length;

  useFakeTimers();
  await app.logic.saveCurrentPage();
  await expect.poll(errors).toBe(1);
  await vi.advanceTimersByTimeAsync(1_000);
  await expect.poll(errors).toBe(2);
  await vi.advanceTimersByTimeAsync(2_000);
  await expect.poll(errors).toBe(3);

  expect(failed.filter((path) => path === STATUS)).toHaveLength(3);
  expect(
    app
      .eventsOfType("showError")
      .map(({ message }) => message)
      .sort(),
  ).toEqual([
    "Could not load auto-tagging rules.",
    "Could not load updates for the saved page.",
  ]);
}, 30000);
