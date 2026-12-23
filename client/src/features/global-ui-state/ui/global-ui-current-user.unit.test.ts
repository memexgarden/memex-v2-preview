// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

describe("global UI current user", () => {
  it("accepts an authenticated user and clears it again", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    expect(globalLogic.state.user).toBeFalsy();

    globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "user-1" }));
    expect(globalLogic.state.user?.id).toBe("user-1");
    expect(globalLogic.state.hasAuthSession).toBe(true);

    globalLogic.setCurrentUser(null);
    expect(globalLogic.state.user).toBeNull();
    expect(globalLogic.state.hasAuthSession).toBe(true);
  });

  it("marks the auth state as loaded", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    expect(globalLogic.state.loadState).not.toBe("success");

    globalLogic.markAuthReady();

    expect(globalLogic.state.loadState).toBe("success");
    expect(globalLogic.state.loadError).toBeNull();
  });

  it("refreshes the current user from the background and adds its public profile", async () => {
    const entitlements: UsageEntitlement = {
      createdAt: 1,
      updatedAt: 1,
      status: "active",
      usageBalancePaygMicros: 1_000_000,
    };
    const openFlags: boolean[] = [];
    const { globalLogic } = await setupGlobalUILogicTest({
      remote: {
        pageInteractions: {
          subscribeToContentChanges: async () => {},
          unsubscribeFromContentChanges: async () => {},
        },
        auth: {
          refreshCurrentUser: async (openIfNotLoggedIn: boolean) => {
            openFlags.push(openIfNotLoggedIn);
            return buildTestUser({
              id: "user-2",
              name: "Second reader",
              entitlements,
            });
          },
        },
      },
    });

    await globalLogic.getCurrentUser(true);

    expect(openFlags).toEqual([true]);
    expect(globalLogic.state.user).toMatchObject({
      id: "user-2",
      entitlements,
    });
    expect(globalLogic.state.hasAuthSession).toBe(true);
    expect(globalLogic.state.publicUserProfilesById["user-2"]).toMatchObject({
      name: "Second reader",
    });
  });

  it("signs the user out when the background has no current user", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      remote: { auth: { refreshCurrentUser: async () => null } },
    });

    await globalLogic.getCurrentUser();

    expect(globalLogic.state.user).toBeNull();
    expect(globalLogic.state.hasAuthSession).toBe(false);
  });

  it("resolves the deferred boot wait at once when nothing is deferred", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();

    await expect(
      globalLogic.whenDeferredBootReleased(),
    ).resolves.toBeUndefined();
  });

  it("holds the deferred boot wait until the bundle is released", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialInputs: { deferBootBundleUntilSearchSettled: true },
    });
    let released = false;
    const waiting = globalLogic.whenDeferredBootReleased().then(() => {
      released = true;
    });
    await Promise.resolve();
    expect(released).toBe(false);

    globalLogic.releaseDeferredBootBundle();
    await waiting;

    expect(released).toBe(true);
    await expect(
      globalLogic.whenDeferredBootReleased(),
    ).resolves.toBeUndefined();
  });

  it("releases a waiting caller on cleanup", async () => {
    const { globalLogic } = await setupGlobalUILogicTest({
      initialInputs: { deferBootBundleUntilSearchSettled: true },
    });
    const onReleased = vi.fn();
    const waiting = globalLogic.whenDeferredBootReleased().then(onReleased);

    await globalLogic.cleanup();
    await waiting;

    expect(onReleased).toHaveBeenCalledOnce();
  });
});
