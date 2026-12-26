import { expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { XSyncStatus } from "@app/common/features/x-sync/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  TwitterInteractionLogic,
  type TwitterInteractionLogicDependencies,
} from "./logic";

const TWEET_URL = "https://x.com/memex/status/11";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

it("saves a bookmark on X itself only while X sync does not", async () => {
  const saveTweetFromFeed = vi.fn(async () => ({}));
  const logic = new TwitterInteractionLogic({
    isOnboardingTwitterUrl: () => false,
    readUser: () => ({ id: "user-1" }),
    bgModules: {
      auth: {
        getCachedCurrentUser: async () => ({
          id: "user-1",
          settings: {
            xIntegration: {
              config: { enabled: true, enabledSaveTypes: ["bookmark"] },
            },
          },
        }),
      },
      pageInteractions: { saveTweetFromFeed },
    },
  } as unknown as TwitterInteractionLogicDependencies);
  const bookmark = (enabled: boolean) =>
    logic.saveTweetViaInteraction({
      url: TWEET_URL,
      saveType: "bookmark",
      xSyncStatus: {
        state: "loaded",
        userId: "user-1",
        status: { connected: true, enabled } as XSyncStatus,
      },
    });

  await bookmark(true);
  expect(saveTweetFromFeed).not.toHaveBeenCalled();

  await bookmark(false);
  expect(saveTweetFromFeed).toHaveBeenCalledWith({
    url: TWEET_URL,
    saveType: "bookmark",
  });
});

it("reports a failed tweet save once after cleanup and respects account ownership", async () => {
  const error = new Error("network down");
  let currentUserId = "user-1";
  const captureError = vi.fn();
  const emitted: ExtUIEvent[] = [];
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => {
    emitted.push(event);
  });

  const firstSave = createDeferred<unknown>();
  const secondSave = createDeferred<unknown>();
  const saveTweetFromFeed = vi
    .fn()
    .mockImplementationOnce(() => firstSave.promise)
    .mockImplementationOnce(() => secondSave.promise);

  const logic = new TwitterInteractionLogic({
    isOnboardingTwitterUrl: () => false,
    readUser: () => ({ id: currentUserId }),
    bgModules: {
      auth: {
        getCachedCurrentUser: async () => ({
          id: currentUserId,
          settings: {
            xIntegration: {
              config: { enabled: true, enabledSaveTypes: ["like"] },
            },
          },
        }),
      },
      pageInteractions: { saveTweetFromFeed },
      errorHandling: { events: { emitDetached: captureError } },
    },
  } as unknown as TwitterInteractionLogicDependencies);
  logic.attachEvents(events);
  await logic.initialize();

  const firstPending = logic.saveTweetViaInteraction({
    url: TWEET_URL,
    saveType: "like",
    userId: "user-1",
  });
  await vi.waitFor(() => {
    expect(saveTweetFromFeed).toHaveBeenCalledTimes(1);
  });
  await logic.cleanup();
  const firstExpectation = expect(firstPending).rejects.toBe(error);
  firstSave.reject(error);
  await firstExpectation;

  expect(captureError).toHaveBeenCalledTimes(1);
  expect(captureError).toHaveBeenCalledWith({
    type: "captureError",
    error,
    options: { context: "save-tweet-via-interaction", errorClass: "red" },
  });
  expect(emitted).toMatchObject([
    {
      type: "showSaveNotification",
      notificationType: "tweet",
      status: "saving",
    },
    {
      type: "showSaveNotification",
      notificationType: "tweet",
      status: "error",
    },
    {
      type: "showError",
      errorCategory: "red",
      message: "Error saving tweet (like): network down",
    },
  ]);

  await logic.initialize();
  emitted.length = 0;
  captureError.mockClear();

  const secondPending = logic.saveTweetViaInteraction({
    url: TWEET_URL,
    saveType: "like",
    userId: "user-1",
  });
  await vi.waitFor(() => {
    expect(saveTweetFromFeed).toHaveBeenCalledTimes(2);
  });
  currentUserId = "user-2";
  await logic.cleanup();
  const secondExpectation = expect(secondPending).rejects.toBe(error);
  secondSave.reject(error);
  await secondExpectation;

  expect(captureError).toHaveBeenCalledTimes(1);
  expect(emitted.filter((event) => event.type === "showError")).toHaveLength(0);
});
