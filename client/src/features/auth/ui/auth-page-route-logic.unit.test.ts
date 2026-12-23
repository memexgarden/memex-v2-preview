// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  authUser,
  createAuthBackground,
  userDoc,
} from "../utils/test-auth-background";
import { AuthPageRouteLogic } from "./auth-page-route-logic";

/** The route Logic on the real auth background with fake outside services. */
async function createLogic({
  demoUserId = "a" as string | null,
  ...inputs
}: Record<string, unknown> & { demoUserId?: string | null } = {}) {
  const background = createAuthBackground({
    signedInAs: authUser("a"),
    users: [userDoc("a")],
  });
  await background.logic.initialize();
  const demoRecord = { userId: demoUserId };
  const route: string[] = [];
  const signedIn: string[] = [];
  const logic = new AuthPageRouteLogic({
    bgModules: { errorHandling: { events: { emitDetached: vi.fn() } } },
    services: { signInLink: { exchange: vi.fn() } },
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
  return { logic, background, demoRecord, route, signedIn, onboarding };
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
});
