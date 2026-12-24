import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from "@app/common/features/demo-mode/types";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { authUser, createAuthBackground } from "../utils/test-auth-background";
import { AuthPageRouteLogic } from "./auth-page-route-logic";
import { deferred } from "./test-auth-form-logic";

/** The sign-in page with the real auth Logic and the accounts of the database. */
async function createLogic({
  isDemoOfOtherUser = false,
  isDemoOwner = false,
  holdDemoSignOut = false,
  path = "/auth",
  ...inputs
}: Record<string, unknown> & {
  isDemoOfOtherUser?: boolean;
  isDemoOwner?: boolean;
  holdDemoSignOut?: boolean;
  path?: string;
} = {}) {
  const { firstUser, secondUser, holdNext, sql, storage } =
    await setupSharedReadApp();
  window.history.replaceState(null, "", path);
  const userId = firstUser.id;
  const demoUserId = isDemoOfOtherUser ? secondUser.id : userId;
  const background = createAuthBackground({
    signedInAs: authUser(
      isDemoOwner ? LOCAL_LANDING_DEMO_OWNER_USER_ID : userId,
    ),
    userStorage: storage.user,
  });
  await background.logic.initialize();
  const demoSignOut = holdDemoSignOut
    ? background.hold("auth.signOut")
    : undefined;
  const demoRecord = { userId: demoUserId as string | null };
  const captureError = vi.fn();
  const linkAnswer = deferred<{ accessToken: string }>();
  const route: string[] = [];
  const signedIn: string[] = [];
  const logic = new AuthPageRouteLogic({
    bgModules: { errorHandling: { events: { emitDetached: captureError } } },
    services: {
      signInLink: {
        exchange: () =>
          Effect.tryPromise({
            try: () => linkAnswer.promise,
            catch: (error) => error,
          }),
      },
    },
    handoffs: {
      buildObsidianCallbackUrl: (params: Record<string, string>) =>
        `obsidian://callback?${new URLSearchParams(params)}`,
      landingDemoConversion: {
        getExpectedUserId: () => demoRecord.userId,
        clear: () => {
          demoRecord.userId = null;
        },
      },
      prepareNavigation: (target: string) =>
        void route.push(`prepare ${target}`),
    },
    initialInputs: {
      auth: background.logic,
      globalLogic: {
        clearWebsiteAuthentication: () => undefined,
        completeWebsiteAuthentication: (user: { id: string }) =>
          void signedIn.push(user.id),
        markAuthReady: () => void signedIn.push("ready"),
      },
      navigate: (target: string) => void route.push(`open ${target}`),
      search: "?signIn=1",
      postAuthTarget: "/dashboard",
      onboardingPath: "/get-started",
      dashboardPostAuthTarget: "/dashboard",
      previewTwitterHandle: null,
      isAuthRelay: false,
      isOAuthAuthorizeFlow: false,
      isObsidianBrowserAuthFlow: false,
      isLandingDemoSignupConversion: false,
      ...inputs,
    },
  } as never);
  await logic.initialize();
  const onboarding = async () => {
    const { rows } = await sql.query<{ path: { status?: string } }>(
      "select onboarding_path as path from public.user_profiles where id = $1",
      [userId],
    );
    return rows[0].path.status;
  };
  return {
    logic,
    userId,
    demoUserId,
    /** Holds the first request of the conversion, before it stores anything. */
    holdConversion: () => {
      storage.user.clearUserCache();
      return holdNext("user_profiles");
    },
    background,
    demoRecord,
    route,
    signedIn,
    onboarding,
    captureError,
    linkAnswer,
    demoSignOut,
  };
}

describe("AuthPageRouteLogic", () => {
  afterEach(() => vi.restoreAllMocks());

  it("prepares the navigation before it opens the target", async () => {
    const { logic, route, signedIn, userId } = await createLogic();
    await logic.handleAuthSuccess();

    expect(signedIn).toEqual([userId]);
    expect(route).toEqual(["prepare /dashboard", "open /dashboard"]);
    await logic.cleanup();
  });

  it("signs in without a navigation in an auth relay", async () => {
    const { logic, route, signedIn, userId } = await createLogic({
      isAuthRelay: true,
    });
    await logic.handleAuthSuccess();

    expect(signedIn).toEqual([userId, "ready"]);
    expect(route).toEqual([]);
    await logic.cleanup();
  });

  it("returns the refreshed session to Obsidian", async () => {
    const { logic, route } = await createLogic({
      isObsidianBrowserAuthFlow: true,
    });
    const assign = vi
      .spyOn(window.location, "assign")
      .mockImplementation(() => undefined);
    await logic.handleAuthSuccess();

    const url = new URL(String(assign.mock.calls[0]?.[0]));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      accessToken: "access",
      refreshToken: "refresh",
      search: "?signIn=1",
    });
    expect(route).toEqual([]);
    await logic.cleanup();
  });

  it("stores the onboarding of the demo user and clears the demo record", async () => {
    const { logic, demoRecord, onboarding } = await createLogic({
      isLandingDemoSignupConversion: true,
    });
    await logic.handleAuthSuccess();

    expect(await onboarding()).toBe("in_progress");
    expect(demoRecord.userId).toBeNull();
    await logic.cleanup();
  });

  it("does not convert another user", async () => {
    const { logic, demoRecord, demoUserId, onboarding } = await createLogic({
      isLandingDemoSignupConversion: true,
      isDemoOfOtherUser: true,
    });
    await logic.handleAuthSuccess();

    expect(await onboarding()).toBeUndefined();
    expect(demoRecord.userId).toBe(demoUserId);
    await logic.cleanup();
  });

  it("keeps the demo record when the conversion fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { logic, demoRecord, route, userId, ...page } = await createLogic({
      isLandingDemoSignupConversion: true,
    });
    const request = page.holdConversion();
    const done = logic.handleAuthSuccess();
    await request.reached;
    request.fail(new Error("offline"));
    await done;

    expect(logic.state.completeAuthError).toContain("offline");
    expect(await page.onboarding()).toBeUndefined();
    expect(demoRecord.userId).toBe(userId);
    expect(route).toEqual([]);
    await logic.cleanup();
  });

  it("finishes the demo conversion when the page closes", async () => {
    const { logic, demoRecord, route, onboarding, holdConversion } =
      await createLogic({ isLandingDemoSignupConversion: true });
    const request = holdConversion();
    const done = logic.handleAuthSuccess();
    await request.reached;
    await logic.cleanup();
    expect(await onboarding()).toBeUndefined();
    request.release();
    await done;

    expect(await onboarding()).toBe("in_progress");
    expect(demoRecord.userId).toBeNull();
    expect(route).toEqual([]);
  });

  it("converts the demo user of a sign-in that ends after the page closed", async () => {
    const { logic, demoRecord, route, signedIn, onboarding } =
      await createLogic({ isLandingDemoSignupConversion: true });
    await logic.cleanup();
    await logic.handleAuthSuccess();

    expect(await onboarding()).toBe("in_progress");
    expect(demoRecord.userId).toBeNull();
    expect([...route, ...signedIn]).toEqual([]);
  });

  it("reports a failed conversion once after the page closed", async () => {
    const { logic, demoRecord, route, captureError, userId, holdConversion } =
      await createLogic({ isLandingDemoSignupConversion: true });
    const request = holdConversion();
    const done = logic.handleAuthSuccess();
    await request.reached;
    await logic.cleanup();
    request.fail(new Error("offline"));
    await done;

    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        type: "captureError",
        error: expect.objectContaining({
          message: expect.stringContaining("offline"),
        }),
      }),
    );
    expect(demoRecord.userId).toBe(userId);
    expect(route).toEqual([]);
  });

  it("reports a navigation that throws and leaves the form usable", async () => {
    const error = new Error("blocked");
    const { logic, captureError } = await createLogic({
      navigate: () => {
        throw error;
      },
    });
    await logic.handleAuthSuccess();

    expect(logic.state).toMatchObject({
      completeAuthError: "blocked",
      isNavigatingAfterAuth: false,
    });
    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "captureError", error }),
    );
    await logic.cleanup();
  });

  it.each([{ fails: false }, { fails: true }])(
    "finishes a sign-in link after the page closed, link fails: $fails",
    async ({ fails }) => {
      const { logic, linkAnswer, background, route, captureError } =
        await createLogic({ path: "/auth?mode=sign-in-link#token=link-1" });
      expect(window.location.hash).toBe("");
      await logic.cleanup();
      if (fails) linkAnswer.reject(new Error("offline"));
      else linkAnswer.resolve({ accessToken: "link-access" });

      const signIns = () =>
        background.trace.filter((entry) => entry.includes("link-access"));
      await vi.waitFor(() =>
        expect([signIns().length, captureError.mock.calls.length]).toEqual(
          fails ? [0, 1] : [1, 0],
        ),
      );
      expect(route).toEqual([]);
    },
  );

  it("signs a persisted demo user out", async () => {
    const { logic, background, captureError } = await createLogic({
      isDemoOwner: true,
    });
    await vi.waitFor(() => expect(background.server.authUser).toBeNull());
    expect(captureError).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("reports a demo sign-out that fails after the page closed", async () => {
    const { logic, background, captureError, demoSignOut } = await createLogic({
      isDemoOwner: true,
      holdDemoSignOut: true,
    });
    await vi.waitFor(() => expect(background.trace).toContain("auth.signOut"));
    background.failures.set("auth.signOut", new Error("offline"));
    await logic.cleanup();
    demoSignOut?.();
    await vi.waitFor(() => expect(captureError).toHaveBeenCalledOnce());
    expect(background.server.authUser).not.toBeNull();
  });
});
