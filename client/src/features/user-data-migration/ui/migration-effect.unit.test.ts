// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SelfServeMigrationStatus } from "@app/common/features/user-data-migration/types";
import { MigrationStatusBannerLogic } from "./migration-status-banner-logic";
import { MigrationWizardLogic } from "./migration-wizard-logic";

const RUNNING: SelfServeMigrationStatus = {
  runId: "run-running",
  status: "running",
  stage: "copying",
  initialCutoffAt: "2026-01-01T00:00:00.000Z",
  finalDeltaCutoffAt: null,
  queuedAt: "2026-01-01T00:00:00.000Z",
  startedAt: "2026-01-01T00:00:10.000Z",
  completedAt: null,
  failedAt: null,
  dismissedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:10.000Z",
  supportReference: "ref-running",
};

function createWizard(auth: Record<string, unknown>) {
  const navigate = vi.fn();
  const captureError = vi.fn();
  const logic = new MigrationWizardLogic({
    services: {
      legacyMigrationAuth: {
        openSession: vi.fn(async () => ({
          hasUser: () => false,
          signInWithEmail: vi.fn(),
          signInWithGoogle: vi.fn(),
          getIdToken: vi.fn(async () => "firebase-token"),
        })),
      },
    },
    bgModules: {
      auth: {
        waitForSync: vi.fn(async () => undefined),
        getCurrentAuthUser: vi.fn(async () => null),
        hydrateCurrentUserProfile: vi.fn(async () => undefined),
        getSelfServeMigrationStatus: vi.fn(async () => ({ status: null })),
        ...auth,
      },
      errorHandling: { events: { emitDetached: captureError } },
    },
    globalLogic: { clearWebsiteAuthentication: vi.fn() },
    storage: {},
    initialInputs: { navigate },
  } as never);
  return { logic, navigate, captureError };
}

afterEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
});

describe("MigrationStatusBannerLogic polling teardown and active owner check", () => {
  it("stops polling on cleanup and suppresses late status responses", async () => {
    vi.useFakeTimers();
    const lateStatus = Promise.withResolvers<{
      status: SelfServeMigrationStatus;
    }>();
    let calls = 0;
    const auth = {
      getSelfServeMigrationStatus: vi.fn(() => {
        calls += 1;
        if (calls === 1) {
          return Promise.resolve({ status: RUNNING });
        }
        return lateStatus.promise;
      }),
      dismissSelfServeMigration: vi.fn(async () => undefined),
    };
    const onVisibilityChange = vi.fn();
    const logic = new MigrationStatusBannerLogic({
      auth,
      initialInputs: { onVisibilityChange },
    } as never);

    await logic.initialize();
    expect(logic.state.status).toEqual(RUNNING);
    expect(onVisibilityChange).toHaveBeenCalledExactlyOnceWith(true);

    // Advance one interval so a second refresh is in flight.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(calls).toBe(2);

    await logic.cleanup();
    expect(onVisibilityChange).toHaveBeenLastCalledWith(false);

    // Resolving the stale read after cleanup must not display status or notify visibility.
    lateStatus.resolve({ status: RUNNING });
    await Promise.resolve();
    await Promise.resolve();
    expect(onVisibilityChange).toHaveBeenCalledTimes(2);

    // Advancing timers further must not trigger any more polls.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toBe(2);
  });
});

describe("MigrationWizardLogic Rule W survival", () => {
  it("completes a submitted migration start even if the wizard cleans up mid-request", async () => {
    const startGate = Promise.withResolvers<{
      status: SelfServeMigrationStatus;
    }>();
    const startSelfServeMigration = vi.fn(() => startGate.promise);
    const { logic, navigate } = createWizard({ startSelfServeMigration });

    await logic.initialize();
    const starting = logic.handleV2AuthSuccess();

    await vi.waitFor(() => {
      expect(startSelfServeMigration).toHaveBeenCalledExactlyOnceWith({
        firebaseIdToken: "firebase-token",
      });
    });

    await logic.cleanup();
    startGate.resolve({ status: RUNNING });
    await starting;

    expect(
      window.localStorage.getItem("memex:v1-migration-started"),
    ).not.toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("starts a submitted migration when the wizard closes during the profile read", async () => {
    const profile = Promise.withResolvers<void>();
    const startSelfServeMigration = vi.fn(async () => ({ status: RUNNING }));
    const { logic, captureError } = createWizard({
      hydrateCurrentUserProfile: () => profile.promise,
      startSelfServeMigration,
    });
    await logic.initialize();
    const starting = logic.handleV2AuthSuccess();
    await logic.cleanup();
    profile.resolve();
    await starting;

    expect(startSelfServeMigration).toHaveBeenCalledTimes(1);
    expect(captureError).not.toHaveBeenCalled();
  });

  it("reports a submitted migration that fails after the wizard closes", async () => {
    const started = Promise.withResolvers<never>();
    const { logic, captureError } = createWizard({
      startSelfServeMigration: () => started.promise,
    });
    await logic.initialize();
    const starting = logic.handleV2AuthSuccess();
    await logic.cleanup();
    started.reject(new Error("Start failed"));
    await starting;

    expect(captureError).toHaveBeenCalledTimes(1);
  });
});

describe("answers and callbacks that throw", () => {
  it("shows a refresh error when the banner gets no status object", async () => {
    const logic = new MigrationStatusBannerLogic({
      auth: { getSelfServeMigrationStatus: async () => null },
      initialInputs: { onVisibilityChange: vi.fn() },
    } as never);
    await logic.initialize();
    expect(logic.state.refreshState).toBe("error");
    await expect(logic.refresh()).rejects.toThrow(TypeError);
    await logic.cleanup();
  });

  it("shows and reports an error when the migration start gives no object", async () => {
    const { logic, captureError } = createWizard({
      startSelfServeMigration: async () => null,
    });
    await logic.initialize();
    await logic.handleV2AuthSuccess();
    expect(logic.state.step).toBe("error");
    expect(captureError).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });

  it("reports a navigation that throws and rejects the action", async () => {
    const { logic, navigate, captureError } = createWizard({
      getCurrentUser: async () => null,
    });
    navigate.mockImplementation(() => {
      throw new Error("Navigation failed");
    });
    await logic.initialize();
    await expect(logic.continueToProduct()).rejects.toThrow(
      "Navigation failed",
    );
    expect(captureError).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });
});
