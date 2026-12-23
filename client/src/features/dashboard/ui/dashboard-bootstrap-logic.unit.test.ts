import { describe, expect, it, onTestFinished } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import {
  DashboardBootstrapLogic,
  type DashboardBootstrapLogicProps,
} from "./dashboard-bootstrap-logic";

type Props = DashboardBootstrapLogicProps<string>;
type AuthUser = Awaited<ReturnType<Props["getCurrentAuthUser"]>>;

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Opens the page. Each read ends when the test says so. */
async function openDashboard(inputs: Partial<Props> = {}) {
  const logger = new MemoryLoggerService();
  const bootstrap = Promise.withResolvers<string>();
  const authUsers = [
    Promise.withResolvers<AuthUser>(),
    Promise.withResolvers<AuthUser>(),
  ];
  const signups: string[] = [];
  let authReads = 0;
  const logic = new DashboardBootstrapLogic<string>({
    services: { logger },
    initialInputs: {
      getInitialBootstrap: () => "initial",
      readBootstrapSync: () => null,
      loadBootstrap: () => bootstrap.promise,
      isLandingDemoRoute: true,
      isSidebarDashboard: false,
      getCurrentAuthUser: () => authUsers[authReads++].promise,
      startLandingDemoSignup: (userId) => signups.push(userId),
      ...inputs,
    },
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  const [banner, signup] = authUsers;
  return {
    logic,
    bootstrap,
    banner,
    signup,
    signups,
    messages: () => logger.entries.map(({ message }) => message),
  };
}

describe("DashboardBootstrapLogic", () => {
  it("shows the stored bootstrap and the banner of an anonymous user", async () => {
    const { logic, bootstrap, banner, messages } = await openDashboard();
    bootstrap.resolve("stored");
    banner.resolve({ uid: "demo", isAnonymous: true });
    await settled();
    expect(logic.state).toMatchObject({
      bootstrap: "stored",
      loadBootstrapState: "success",
      isLandingDemoBannerVisible: true,
      resolveLandingDemoBannerState: "success",
    });
    expect(messages()).toEqual([]);
  });

  it("logs failed reads while the page is open", async () => {
    const { logic, bootstrap, banner, messages } = await openDashboard();
    bootstrap.reject(new Error("bootstrap failed"));
    banner.reject(new Error("auth failed"));
    await settled();
    expect(logic.state).toMatchObject({
      bootstrap: "initial",
      loadBootstrapError: "bootstrap failed",
      resolveLandingDemoBannerError: "auth failed",
    });
    expect(messages().toSorted()).toEqual([
      "Failed to load dashboard bootstrap state",
      "Failed to resolve landing demo account state",
    ]);
  });

  it("logs nothing when the reads fail after the page closes", async () => {
    const { logic, bootstrap, banner, signup, messages } =
      await openDashboard();
    const signingUp = logic.handleLandingDemoSignup();
    await logic.cleanup();
    bootstrap.reject(new Error("bootstrap failed"));
    banner.reject(new Error("auth failed"));
    signup.reject(new Error("auth failed"));
    await signingUp;
    await settled();
    expect(messages()).toEqual([]);
  });

  it("starts the signup of an anonymous user", async () => {
    const { logic, signup, signups } = await openDashboard();
    const signingUp = logic.handleLandingDemoSignup();
    signup.resolve({ uid: "demo", isAnonymous: true });
    await signingUp;
    expect(signups).toEqual(["demo"]);
    expect(logic.state.landingDemoSignupState).toBe("success");
  });

  it("starts no signup after the page closes", async () => {
    const { logic, signup, signups } = await openDashboard();
    const signingUp = logic.handleLandingDemoSignup();
    await logic.cleanup();
    signup.resolve({ uid: "demo", isAnonymous: true });
    await signingUp;
    await settled();
    expect(signups).toEqual([]);
  });

  it("shows and logs a signup that throws", async () => {
    const { logic, signup, messages } = await openDashboard({
      startLandingDemoSignup: () => {
        throw new Error("signup failed");
      },
    });
    const signingUp = logic.handleLandingDemoSignup();
    signup.resolve({ uid: "demo", isAnonymous: true });
    await signingUp;
    expect(logic.state).toMatchObject({
      landingDemoSignupState: "error",
      landingDemoSignupError: "signup failed",
    });
    expect(messages()).toEqual(["Failed to start landing demo signup"]);
  });
});
