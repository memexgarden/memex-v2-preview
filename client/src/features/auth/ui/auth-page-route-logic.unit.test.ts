// @vitest-environment happy-dom
import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from "@app/common/features/demo-mode/types";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  authUser,
  createAuthBackground,
  userDoc,
} from "../utils/test-auth-background";
import { AuthPageRouteLogic } from "./auth-page-route-logic";
import { deferred } from "./test-auth-form-logic";

async function createLogic({
  demoUserId = "a" as string | null,
  sessionUserId = "a",
  holdDemoSignOut = false,
  ...inputs
}: Record<string, unknown> & {
  demoUserId?: string | null;
  sessionUserId?: string;
  holdDemoSignOut?: boolean;
} = {}) {
  const background = createAuthBackground({
    signedInAs: authUser(sessionUserId),
    users: [userDoc(sessionUserId)],
  });
  await background.logic.initialize();
  const demoSignOut = holdDemoSignOut
    ? background.hold("auth.signOut")
    : undefined;
  const demoRecord = { userId: demoUserId };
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
  const onboarding = () => background.users.get("a")?.onboardingPath;
  return {
    logic,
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
  beforeEach(() => window.history.replaceState(null, "", "/auth"));
  afterEach(() => vi.restoreAllMocks());

  it("prepares the navigation before it opens the target", async () => {
    const { logic, route, signedIn } = await createLogic();
    await logic.handleAuthSuccess();

    expect(signedIn).toEqual(["a"]);
    expect(route).toEqual(["prepare /dashboard", "open /dashboard"]);
    await logic.cleanup();
  });

  it("signs in without a navigation in an auth relay", async () => {
    const { logic, route, signedIn } = await createLogic({ isAuthRelay: true });
    await logic.handleAuthSuccess();

    expect(signedIn).toEqual(["a", "ready"]);
    expect(route).toEqual([]);
    await logic.cleanup();
  });

  it("returns the refreshed session to Obsidian", async () => {
    const assign = vi
      .spyOn(window.location, "assign")
      .mockImplementation(() => undefined);
    const { logic, route } = await createLogic({
      isObsidianBrowserAuthFlow: true,
    });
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

    expect(onboarding()).toMatchObject({ status: "in_progress" });
    expect(demoRecord.userId).toBeNull();
    await logic.cleanup();
  });

  it("does not convert another user", async () => {
    const { logic, demoRecord, onboarding } = await createLogic({
      isLandingDemoSignupConversion: true,
      demoUserId: "b",
    });
    await logic.handleAuthSuccess();

    expect(onboarding()).toBeUndefined();
    expect(demoRecord.userId).toBe("b");
    await logic.cleanup();
  });

  it("keeps the demo record when the conversion fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { logic, background, demoRecord, route } = await createLogic({
      isLandingDemoSignupConversion: true,
    });
    background.failures.set("user.update", new Error("offline"));
    await logic.handleAuthSuccess();

    expect(logic.state.completeAuthError).toBe("offline");
    expect(demoRecord.userId).toBe("a");
    expect(route).toEqual([]);
    await logic.cleanup();
  });

  it("finishes the demo conversion when the page closes", async () => {
    const { logic, background, demoRecord, route, onboarding } =
      await createLogic({ isLandingDemoSignupConversion: true });
    const release = background.hold("user.update");
    const done = logic.handleAuthSuccess();
    await vi.waitFor(() =>
      expect(background.trace).toContain("user.update a onboardingPath"),
    );
    await logic.cleanup();
    release();
    await done;

    expect(onboarding()).toMatchObject({ status: "in_progress" });
    expect(demoRecord.userId).toBeNull();
    expect(route).toEqual([]);
  });

  it("converts the demo user of a sign-in that ends after the page closed", async () => {
    const { logic, demoRecord, route, signedIn, onboarding } =
      await createLogic({ isLandingDemoSignupConversion: true });
    await logic.cleanup();
    await logic.handleAuthSuccess();

    expect(onboarding()).toMatchObject({ status: "in_progress" });
    expect(demoRecord.userId).toBeNull();
    expect([...route, ...signedIn]).toEqual([]);
  });

  it("reports a failed conversion once after the page closed", async () => {
    const { logic, background, demoRecord, route, captureError } =
      await createLogic({ isLandingDemoSignupConversion: true });
    const release = background.hold("user.update");
    const error = new Error("offline");
    const done = logic.handleAuthSuccess();
    await vi.waitFor(() =>
      expect(background.trace).toContain("user.update a onboardingPath"),
    );
    background.failures.set("user.update", error);
    await logic.cleanup();
    release();
    await done;

    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "captureError", error }),
    );
    expect(demoRecord.userId).toBe("a");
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
      window.history.replaceState(
        null,
        "",
        "/auth?mode=sign-in-link#token=link-1",
      );
      const { logic, linkAnswer, background, route, captureError } =
        await createLogic();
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
      sessionUserId: LOCAL_LANDING_DEMO_OWNER_USER_ID,
    });
    await vi.waitFor(() => expect(background.server.authUser).toBeNull());
    expect(captureError).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("reports a demo sign-out that fails after the page closed", async () => {
    const { logic, background, captureError, demoSignOut } = await createLogic({
      sessionUserId: LOCAL_LANDING_DEMO_OWNER_USER_ID,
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
