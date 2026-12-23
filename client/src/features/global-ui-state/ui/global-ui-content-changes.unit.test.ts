// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UserDoc } from "@app/common/features/users/types";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

const HIDDEN_GRACE_MS = 30_000;
const IDLE_MS = 5 * 60_000;

afterEach(() => {
  vi.useRealTimers();
  setDocumentHidden(false);
});

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });
}

async function setupContentChangesTest(options?: { subscribeError?: Error }) {
  let currentUser: UserDoc | null = buildTestUser();
  const subscribeToContentChanges = vi.fn(
    async (_params: { subscriptionId: string }) => {
      if (options?.subscribeError) {
        throw options.subscribeError;
      }
    },
  );
  const unsubscribeFromContentChanges = vi.fn(
    async (_params: { subscriptionId: string }) => {},
  );
  const harness = await setupGlobalUILogicTest({
    remote: {
      auth: { refreshCurrentUser: async () => currentUser },
      pageInteractions: {
        subscribeToContentChanges,
        unsubscribeFromContentChanges,
      },
    },
  });
  return {
    ...harness,
    subscribeToContentChanges,
    unsubscribeFromContentChanges,
    setRemoteUser: (user: UserDoc | null) => {
      currentUser = user;
    },
  };
}

describe("global UI content changes subscription", () => {
  it("subscribes once for the signed-in user", async () => {
    const { globalLogic, subscribeToContentChanges } =
      await setupContentChangesTest();

    await globalLogic.getCurrentUser();
    await globalLogic.getCurrentUser();

    await vi.waitFor(() => {
      expect(subscribeToContentChanges).toHaveBeenCalledTimes(1);
    });
    expect(subscribeToContentChanges.mock.calls[0]?.[0]).toEqual({
      subscriptionId: expect.any(String),
    });
  });

  it("unsubscribes when the user signs out", async () => {
    const {
      globalLogic,
      subscribeToContentChanges,
      unsubscribeFromContentChanges,
      setRemoteUser,
    } = await setupContentChangesTest();

    await globalLogic.getCurrentUser();
    setRemoteUser(null);
    await globalLogic.getCurrentUser();

    const subscriptionId =
      subscribeToContentChanges.mock.calls[0]?.[0].subscriptionId;
    await vi.waitFor(() => {
      expect(unsubscribeFromContentChanges).toHaveBeenCalledWith({
        subscriptionId,
      });
    });
    expect(subscribeToContentChanges).toHaveBeenCalledTimes(1);
  });

  it("pauses while the user is idle and resumes on activity", async () => {
    const {
      globalLogic,
      subscribeToContentChanges,
      unsubscribeFromContentChanges,
    } = await setupContentChangesTest();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

    await globalLogic.getCurrentUser();
    expect(subscribeToContentChanges).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(IDLE_MS - 1);
    expect(unsubscribeFromContentChanges).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(unsubscribeFromContentChanges).toHaveBeenCalledTimes(1);

    document.dispatchEvent(new Event("pointerdown"));
    expect(subscribeToContentChanges).toHaveBeenCalledTimes(2);
    expect(
      subscribeToContentChanges.mock.calls[1]?.[0].subscriptionId,
    ).not.toBe(subscribeToContentChanges.mock.calls[0]?.[0].subscriptionId);
  });

  it("keeps the subscription while activity continues", async () => {
    const { globalLogic, unsubscribeFromContentChanges } =
      await setupContentChangesTest();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

    await globalLogic.getCurrentUser();
    vi.advanceTimersByTime(IDLE_MS - 1_000);
    document.dispatchEvent(new Event("keydown"));
    vi.advanceTimersByTime(IDLE_MS - 1_000);

    expect(unsubscribeFromContentChanges).not.toHaveBeenCalled();
  });

  it("unsubscribes after the tab stays hidden and subscribes again when visible", async () => {
    const {
      globalLogic,
      subscribeToContentChanges,
      unsubscribeFromContentChanges,
    } = await setupContentChangesTest();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

    await globalLogic.getCurrentUser();
    setDocumentHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(HIDDEN_GRACE_MS - 1);
    expect(unsubscribeFromContentChanges).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(unsubscribeFromContentChanges).toHaveBeenCalledTimes(1);

    setDocumentHidden(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(subscribeToContentChanges).toHaveBeenCalledTimes(2);
  });

  it("keeps the subscription when the tab is visible again within the grace time", async () => {
    const {
      globalLogic,
      subscribeToContentChanges,
      unsubscribeFromContentChanges,
    } = await setupContentChangesTest();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

    await globalLogic.getCurrentUser();
    setDocumentHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(HIDDEN_GRACE_MS - 1);
    setDocumentHidden(false);
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(HIDDEN_GRACE_MS);

    expect(unsubscribeFromContentChanges).not.toHaveBeenCalled();
    expect(subscribeToContentChanges).toHaveBeenCalledTimes(1);
  });

  it("reports a failed subscribe and subscribes again on the next refresh", async () => {
    const { globalLogic, capturedErrors, subscribeToContentChanges } =
      await setupContentChangesTest({
        subscribeError: new Error("realtime down"),
      });

    await globalLogic.getCurrentUser();

    await vi.waitFor(() => {
      expect(capturedErrors).toContainEqual(
        expect.objectContaining({
          type: "captureError",
          options: {
            context: "content-changes:subscribe",
            errorClass: "yellow",
          },
        }),
      );
    });
    setDocumentHidden(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(subscribeToContentChanges).toHaveBeenCalledTimes(2);
  });

  it("unsubscribes on cleanup", async () => {
    const {
      globalLogic,
      subscribeToContentChanges,
      unsubscribeFromContentChanges,
    } = await setupContentChangesTest();

    await globalLogic.getCurrentUser();
    await globalLogic.cleanup();

    const subscriptionId =
      subscribeToContentChanges.mock.calls[0]?.[0].subscriptionId;
    expect(unsubscribeFromContentChanges).toHaveBeenCalledWith({
      subscriptionId,
    });
  });
});
