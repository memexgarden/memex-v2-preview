// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthPageRouteLogic } from "./auth-page-route-logic";

const USER = { id: "user-1", name: "Ada", entitlements: null };

function createLogic(inputs: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const auth = {
    refreshIdToken: vi.fn(async () => ({
      accessToken: "access",
      refreshToken: "refresh",
    })),
    getCurrentUser: vi.fn(async () => USER),
    getCurrentAuthUser: vi.fn(async () => ({
      uid: "user-1",
      isAnonymous: false,
    })),
    startLandingDemoConversionOnboarding: vi.fn(async () => {
      calls.push("convert");
      return USER;
    }),
  };
  const handoffs = {
    buildObsidianCallbackUrl: vi.fn(() => "obsidian://callback"),
    landingDemoConversion: {
      getExpectedUserId: vi.fn((): string | null => "user-1"),
      clear: vi.fn(() => void calls.push("clear")),
    },
    prepareNavigation: vi.fn(
      (target: string) => void calls.push(`prepare ${target}`),
    ),
  };
  const globalLogic = {
    clearWebsiteAuthentication: vi.fn(),
    completeWebsiteAuthentication: vi.fn(),
    markAuthReady: vi.fn(),
  };
  const navigate = vi.fn((target: string) => void calls.push(`go ${target}`));
  const logic = new AuthPageRouteLogic({
    bgModules: { errorHandling: { events: { emitDetached: vi.fn() } } },
    services: { signInLink: { exchange: vi.fn() } },
    handoffs,
    initialInputs: {
      auth,
      globalLogic,
      navigate,
      search: "?obsidian=1",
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
  return { logic, auth, handoffs, globalLogic, navigate, calls };
}

describe("AuthPageRouteLogic", () => {
  beforeEach(() => window.history.replaceState(null, "", "/auth"));
  afterEach(() => vi.restoreAllMocks());

  it("prepares the navigation before it opens the target", async () => {
    const { logic, calls } = createLogic();
    await logic.initialize();
    await logic.handleAuthSuccess({ user: USER } as never);

    expect(calls).toEqual(["prepare /dashboard", "go /dashboard"]);
    await logic.cleanup();
  });

  it("does not navigate in an auth relay", async () => {
    const { logic, globalLogic, calls } = createLogic({ isAuthRelay: true });
    await logic.initialize();
    await logic.handleAuthSuccess({ user: USER } as never);

    expect(globalLogic.markAuthReady).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
    await logic.cleanup();
  });

  it("returns the refreshed session to Obsidian", async () => {
    const assign = vi
      .spyOn(window.location, "assign")
      .mockImplementation(() => undefined);
    const { logic, handoffs, navigate } = createLogic({
      isObsidianBrowserAuthFlow: true,
    });
    await logic.initialize();
    await logic.handleAuthSuccess();

    expect(handoffs.buildObsidianCallbackUrl).toHaveBeenCalledWith({
      accessToken: "access",
      refreshToken: "refresh",
      search: "?obsidian=1",
    });
    expect(assign).toHaveBeenCalledWith("obsidian://callback");
    expect(navigate).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("clears the demo record only after the conversion", async () => {
    const { logic, calls } = createLogic({
      isLandingDemoSignupConversion: true,
    });
    await logic.initialize();
    await logic.handleAuthSuccess({ user: USER } as never);

    expect(calls.slice(0, 2)).toEqual(["convert", "clear"]);
    await logic.cleanup();
  });

  it("does not convert another user", async () => {
    const { logic, auth, handoffs } = createLogic({
      isLandingDemoSignupConversion: true,
    });
    handoffs.landingDemoConversion.getExpectedUserId.mockReturnValue("user-2");
    await logic.initialize();
    await logic.handleAuthSuccess({ user: USER } as never);

    expect(auth.startLandingDemoConversionOnboarding).not.toHaveBeenCalled();
    expect(handoffs.landingDemoConversion.clear).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("finishes the demo conversion when the page closes", async () => {
    const { logic, auth, handoffs, navigate } = createLogic({
      isLandingDemoSignupConversion: true,
    });
    const conversion = Promise.withResolvers<typeof USER>();
    auth.startLandingDemoConversionOnboarding.mockReturnValue(
      conversion.promise,
    );
    await logic.initialize();
    const done = logic.handleAuthSuccess({ user: USER } as never);
    await vi.waitFor(() =>
      expect(auth.startLandingDemoConversionOnboarding).toHaveBeenCalled(),
    );
    await logic.cleanup();
    conversion.resolve(USER);
    await done;

    expect(handoffs.landingDemoConversion.clear).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  });
});
