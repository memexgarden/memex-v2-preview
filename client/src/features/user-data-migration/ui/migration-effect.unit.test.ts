// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SelfServeMigrationStatus } from "@app/common/features/user-data-migration/types";
import {
  authUser,
  createAuthBackground,
  userDoc,
} from "@/features/auth/utils/test-auth-background";
import { MigrationStatusBannerLogic } from "./migration-status-banner-logic";
import { MigrationWizardLogic } from "./migration-wizard-logic";

const MIGRATION = "self-serve-user-data-migration";
const MIGRATION_CALL = `function.${MIGRATION}`;
const START_CALL = `${MIGRATION_CALL} {"action":"start","firebaseIdToken":"firebase-token"}`;
const STATUS_CALL = `${MIGRATION_CALL} {"action":"status"}`;
const MARKER = "memex:v1-migration-started";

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

/** The wizard on the real account logic, with a V1 account signed out. */
function createWizard() {
  const background = createAuthBackground({ users: [userDoc("a")] });
  background.server.functionResults[MIGRATION] = { status: RUNNING };
  const navigate = vi.fn();
  const captureError = vi.fn();
  const logic = new MigrationWizardLogic({
    services: {
      legacyMigrationAuth: {
        openSession: async () => ({
          hasUser: () => false,
          getIdToken: async () => "firebase-token",
        }),
      },
    },
    bgModules: {
      auth: background.logic.remoteInterface,
      errorHandling: { events: { emitDetached: captureError } },
    },
    globalLogic: { clearWebsiteAuthentication: () => undefined },
    storage: {},
    initialInputs: { navigate },
  } as never);
  /** The V2 sign-in, which submits the migration. */
  const signIn = () => {
    background.server.authUser = authUser("a");
    return logic.handleV2AuthSuccess();
  };
  return { background, logic, navigate, captureError, signIn };
}

function createBanner() {
  const background = createAuthBackground({ signedInAs: authUser("a") });
  background.server.functionResults[MIGRATION] = { status: RUNNING };
  const onVisibilityChange = vi.fn();
  const logic = new MigrationStatusBannerLogic({
    auth: background.logic.remoteInterface,
    initialInputs: { onVisibilityChange },
  } as never);
  const reads = () =>
    background.trace.filter((entry) => entry === STATUS_CALL).length;
  return { background, logic, onVisibilityChange, reads };
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("MigrationStatusBannerLogic", () => {
  it("stops polling on cleanup and ignores a late status", async () => {
    vi.useFakeTimers();
    const { background, logic, onVisibilityChange, reads } = createBanner();
    await logic.initialize();
    expect(logic.state.status).toEqual(RUNNING);

    const release = background.hold(MIGRATION_CALL);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(reads()).toBe(2);
    await logic.cleanup();
    release();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(reads()).toBe(2);
    expect(onVisibilityChange.mock.calls).toEqual([[true], [false]]);
  });

  it("shows a refresh error when the answer has no status object", async () => {
    const { background, logic } = createBanner();
    background.server.functionResults[MIGRATION] = null;
    await logic.initialize();
    expect(logic.state.refreshState).toBe("error");
    await expect(logic.refresh()).rejects.toThrow(TypeError);
    await logic.cleanup();
  });
});

describe("MigrationWizardLogic", () => {
  it("completes a submitted start when the wizard closes during the request", async () => {
    const { background, logic, navigate, signIn } = createWizard();
    await logic.initialize();
    const release = background.hold(MIGRATION_CALL);
    const starting = signIn();
    await vi.waitFor(() => expect(background.trace).toContain(START_CALL));

    await logic.cleanup();
    release();
    await starting;

    expect(JSON.parse(window.localStorage.getItem(MARKER)!)).toEqual({
      runId: RUNNING.runId,
      queuedAt: RUNNING.queuedAt,
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("starts the migration when the wizard closes during the profile read", async () => {
    const { background, logic, captureError, signIn } = createWizard();
    await logic.initialize();
    const release = background.hold("user.profile");
    const starting = signIn();
    await vi.waitFor(() =>
      expect(background.trace).toContain("user.profile a"),
    );
    expect(background.trace).not.toContain(START_CALL);

    await logic.cleanup();
    release();
    await starting;

    expect(background.trace).toContain(START_CALL);
    expect(window.localStorage.getItem(MARKER)).not.toBeNull();
    expect(captureError).not.toHaveBeenCalled();
  });

  it("reports a submitted start that fails after the wizard closes", async () => {
    const { background, logic, captureError, signIn } = createWizard();
    await logic.initialize();
    background.failures.set(MIGRATION_CALL, new Error("Start failed"));
    const release = background.hold(MIGRATION_CALL);
    const starting = signIn();
    await vi.waitFor(() => expect(background.trace).toContain(START_CALL));
    await logic.cleanup();
    release();
    await starting;

    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ error: new Error("Start failed") }),
    );
    expect(window.localStorage.getItem(MARKER)).toBeNull();
  });

  it("shows and reports an error when the start gives no object", async () => {
    const { background, logic, captureError, signIn } = createWizard();
    background.server.functionResults[MIGRATION] = null;
    await logic.initialize();
    await signIn();
    expect(logic.state.step).toBe("error");
    expect(captureError).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });

  it("reports a navigation that throws and rejects the action", async () => {
    const { logic, navigate, captureError } = createWizard();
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
