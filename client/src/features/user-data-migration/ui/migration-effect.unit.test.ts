import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { SelfServeMigrationStatus } from "@app/common/features/user-data-migration/types";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  setupSharedReadApp,
  runOnTestServer,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { MigrationStatusBannerLogic } from "./migration-status-banner-logic";
import { MigrationWizardLogic } from "./migration-wizard-logic";

runOnTestServer();

const MIGRATION = "self-serve-user-data-migration";
const START = { action: "start", firebaseIdToken: "firebase-token" };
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

/** The real account Logic and database. The migration server is a double. */
async function openAccount(options?: { signedOut?: boolean }) {
  const app = await setupSharedReadApp();
  const { auth } = app.services;
  const { getCurrentUser } = auth;
  let isSignedIn = !options?.signedOut;
  auth.getCurrentUser = async () => (isSignedIn ? getCurrentUser() : null);
  const { calls, holdRequest } = watchCloudCalls(app);
  app.cloud.setMockResponse(MIGRATION, { status: RUNNING });
  return {
    ...app,
    signIn: () => {
      isSignedIn = true;
    },
    answerWithNothing: () => app.cloud.setMockResponse(MIGRATION, null),
    holdMigration: (index?: number) => holdRequest(MIGRATION, index),
    migrationCalls: () => calls.filter((name) => name === MIGRATION).length,
  };
}

/** The wizard with a V1 account and without a session of a V2 account. */
async function createWizard() {
  const account = await openAccount({ signedOut: true });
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
      auth: account.modules.auth.remoteInterface,
      errorHandling: { events: { emitDetached: captureError } },
    },
    globalLogic: { clearWebsiteAuthentication: () => undefined },
    storage: {},
    initialInputs: { navigate },
  } as never);
  onTestFinished(() => logic.cleanup());
  /** The V2 sign-in, which submits the migration. */
  const signIn = () => {
    account.signIn();
    return logic.handleV2AuthSuccess();
  };
  return { ...account, logic, navigate, captureError, signIn };
}

async function createBanner() {
  const account = await openAccount();
  const onVisibilityChange = vi.fn();
  const logic = new MigrationStatusBannerLogic({
    auth: account.modules.auth.remoteInterface,
    initialInputs: { onVisibilityChange },
  } as never);
  onTestFinished(() => logic.cleanup());
  return { ...account, logic, onVisibilityChange };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("MigrationStatusBannerLogic", () => {
  it("stops polling on cleanup and ignores a late status", async () => {
    const { logic, onVisibilityChange, ...account } = await createBanner();
    const second = account.holdMigration(2);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    // The page of the shared app has its own timers.
    Object.assign(window, { setInterval, clearInterval });
    await logic.initialize();
    expect(logic.state.status).toEqual(RUNNING);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(await second.reached).toEqual({ action: "status" });
    await logic.cleanup();
    second.release();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(account.migrationCalls()).toBe(2);
    expect(onVisibilityChange.mock.calls).toEqual([[true], [false]]);
  });

  it("shows a refresh error when the answer has no status object", async () => {
    const { answerWithNothing, logic } = await createBanner();
    answerWithNothing();
    await logic.initialize();
    expect(logic.state.refreshState).toBe("error");
    await expect(logic.refresh()).rejects.toThrow(TypeError);
  });
});

describe("MigrationWizardLogic", () => {
  it("completes a submitted start when the wizard closes during the request", async () => {
    const { holdMigration, logic, navigate, signIn } = await createWizard();
    await logic.initialize();
    const start = holdMigration();
    const starting = signIn();
    expect(await start.reached).toEqual(START);

    await logic.cleanup();
    start.release();
    await starting;

    expect(JSON.parse(window.localStorage.getItem(MARKER)!)).toEqual({
      runId: RUNNING.runId,
      queuedAt: RUNNING.queuedAt,
    });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("starts the migration when the wizard closes during the profile read", async () => {
    const { logic, captureError, signIn, ...account } = await createWizard();
    await logic.initialize();
    const start = account.holdMigration();
    const profile = account.holdNext("memex_get_page_user_profile");
    const starting = signIn();
    await profile.reached;
    expect(account.migrationCalls()).toBe(0);

    await logic.cleanup();
    profile.release();
    expect(await start.reached).toEqual(START);
    start.release();
    await starting;

    expect(window.localStorage.getItem(MARKER)).not.toBeNull();
    expect(captureError).not.toHaveBeenCalled();
  });

  it("reports a submitted start that fails after the wizard closes", async () => {
    const { holdMigration, logic, captureError, signIn } = await createWizard();
    await logic.initialize();
    const start = holdMigration();
    const starting = signIn();
    await start.reached;
    await logic.cleanup();
    start.fail(new Error("Start failed"));
    await starting;

    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ error: new Error("Start failed") }),
    );
    expect(window.localStorage.getItem(MARKER)).toBeNull();
  });

  it("shows and reports an error when the start gives no object", async () => {
    const { answerWithNothing, logic, captureError, signIn } =
      await createWizard();
    answerWithNothing();
    await logic.initialize();
    await signIn();
    expect(logic.state.step).toBe("error");
    expect(captureError).toHaveBeenCalledTimes(1);
  });

  it("reports a navigation that throws and rejects the action", async () => {
    const { logic, navigate, captureError } = await createWizard();
    navigate.mockImplementation(() => {
      throw new Error("Navigation failed");
    });
    await logic.initialize();
    await expect(logic.continueToProduct()).rejects.toThrow(
      "Navigation failed",
    );
    expect(captureError).toHaveBeenCalledTimes(1);
  });
});
