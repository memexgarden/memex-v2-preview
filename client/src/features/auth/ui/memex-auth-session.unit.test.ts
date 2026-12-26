import { Effect } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { AuthUser } from "@app/common/features/auth/services/types";
import {
  deserializeRpcError,
  serializeRpcError,
} from "@app/common/features/core/utils/serialize-error";
import {
  InitializationCancelledError,
  type TaskState,
} from "@app/common/features/core/logic/logic";
import {
  LANDING_DEMO_ACCOUNT_EMAIL,
  LOCAL_LANDING_DEMO_OWNER_USER_ID,
  PRODUCTION_LANDING_DEMO_OWNER_USER_ID,
} from "@app/common/features/demo-mode/types";
import { createApp } from "@/features/core/tests";
import { createPublicFrontendApp } from "@/features/core/live/create-public-frontend-app";
import { DiagnosticLoggerService } from "@/features/error-handling/services/diagnostic-logger-service";
import {
  CallbackErrorHandlingService,
  type ErrorHandlingReport,
} from "@/features/error-handling/services/callback-error-handling-service";
import type { FrontendAuthService } from "@/features/core/types";
import { withAuthTimeoutEffect } from "../utils/with-auth-timeout";
import { AuthGlobalPlugin } from "./auth-global-plugin";

type AuthListener = (user: AuthUser | null) => void;
type AuthSub = { listener: AuthListener; unsubscribe: () => void };

const demoUser = (uid: string): AuthUser => ({
  uid,
  isAnonymous: false,
  email: LANDING_DEMO_ACCOUNT_EMAIL,
  displayName: null,
  photoURL: null,
  created_at: null,
});
const localUser = demoUser(LOCAL_LANDING_DEMO_OWNER_USER_ID);
const prodUser = demoUser(PRODUCTION_LANDING_DEMO_OWNER_USER_ID);

const state = (
  loadSessionState: TaskState,
  user: AuthUser | null = null,
  loadSessionError: string | null = null,
) => ({
  isSignedIn: user !== null,
  userId: user?.uid ?? null,
  loadSessionState,
  loadSessionError,
});

function setupPlugin(reports?: ErrorHandlingReport[]) {
  let active: AuthSub | null = null;
  let read = Promise.withResolvers<AuthUser | null>();
  let started = Promise.withResolvers<AuthSub>();
  const auth: FrontendAuthService = {
    getCurrentSession: vi.fn(async () => null),
    getCurrentUser: vi.fn(() => {
      if (!active) throw new Error("Expected auth listener before read");
      started.resolve(active);
      return read.promise;
    }),
    onAuthStateChanged: vi.fn((listener: AuthListener) => {
      const unsubscribe = vi.fn(() => {
        if (active?.listener === listener) active = null;
      });
      active = { listener, unsubscribe };
      return unsubscribe;
    }),
    signOut: vi.fn(async () => {
      active?.listener(null);
    }),
  };
  const app = createApp();
  const host = new CallbackErrorHandlingService({
    report: (report) => reports?.push(report),
  });
  const logger = reports
    ? new DiagnosticLoggerService({
        consoleLogger: app.services.logger,
        captureError: host.captureError,
        captureMessage: host.captureMessage,
      })
    : app.services.logger;
  const plugin = new AuthGlobalPlugin({
    ...app,
    services: { ...app.services, auth, logger },
  });
  onTestFinished(() => plugin.cleanup());

  const startRun = async () => {
    const current = Promise.withResolvers<AuthUser | null>();
    read = current;
    started = Promise.withResolvers<AuthSub>();
    const initP = plugin.initialize();
    return { initP, read: current, ...(await started.promise) };
  };
  const cancelRun = async (initP: Promise<void>) => {
    const cancelled = expect(initP).rejects.toBeInstanceOf(
      InitializationCancelledError,
    );
    await plugin.cleanup();
    await cancelled;
  };
  return { auth, cancelRun, logger: app.services.logger, plugin, startRun };
}

describe("AuthGlobalPlugin session lifecycle", () => {
  it("starts signed out without a background API or auth service", async () => {
    const { logger, runtimeConfig } = createApp().services;
    const runtime = createPublicFrontendApp({ logger, runtimeConfig });
    onTestFinished(() => runtime.dispose());
    const plugin = new AuthGlobalPlugin(runtime.app);
    onTestFinished(() => plugin.cleanup());
    expect(runtime.app.api.background).toBeNull();
    expect(runtime.app.services.auth).toBeNull();
    await plugin.initialize();
    expect(plugin.state).toEqual(state("success"));
    expect(logger.entries).toEqual([]);
  });

  it("reports an active timeout once through the logger without a background API", async () => {
    const reports: ErrorHandlingReport[] = [];
    const { cancelRun, logger, plugin, startRun } = setupPlugin(reports);
    const obsolete = await startRun();
    await cancelRun(obsolete.initP);
    obsolete.read.reject(AbortSignal.abort().reason);
    const { initP, read } = await startRun();
    const cause = await Effect.runPromise(
      withAuthTimeoutEffect(Effect.never, "Auth session lookup", 0),
    ).catch((error: unknown) => error);
    const timeout = deserializeRpcError(serializeRpcError(cause).error);
    read.reject(timeout);
    await initP;
    expect(plugin.state).toEqual(state("error", null, timeout.message));
    expect(logger.entries).toHaveLength(1);
    expect(logger.entries[0]?.fields?.error).toBe(timeout);
    expect(timeout.cause).toBeUndefined();
    expect(reports).toMatchObject([
      {
        type: "error",
        context: "auth-global-plugin:load-session",
        error: { name: "TimeoutError" },
      },
    ]);
    expect(JSON.stringify(reports)).not.toContain(timeout.message);
  });

  it("finishes on an account event before the old read rejects", async () => {
    const { logger, plugin, startRun } = setupPlugin();
    const { initP, listener, read } = await startRun();
    listener(localUser);
    await initP;
    read.reject(new Error("Obsolete session read"));
    await Promise.allSettled([read.promise]);
    expect(plugin.state).toEqual(state("success", localUser));
    expect(logger.entries).toEqual([]);
  });

  it.each([
    { label: "resolution after sign-out", next: null, ok: true },
    { label: "resolution after user change", next: prodUser, ok: true },
    { label: "rejection after sign-out", next: null, ok: false },
    { label: "rejection after user change", next: prodUser, ok: false },
  ])("ignores a superseded getCurrentUser $label", async ({ next, ok }) => {
    const { auth, logger, plugin, startRun } = setupPlugin();
    const { initP, listener, read } = await startRun();
    expect(plugin.state).toEqual(state("running"));

    if (next) listener(next);
    else await auth.signOut();
    expect(plugin.state.isSignedIn).toBe(next !== null);
    expect(plugin.state.userId).toBe(next?.uid ?? null);

    if (ok) read.resolve(localUser);
    else read.reject(new Error("Auth session lookup timed out"));
    await expect(initP).resolves.toBeUndefined();
    await Promise.allSettled([read.promise]);

    expect(plugin.state).toEqual(state("success", next));
    expect(plugin.reader.state).toEqual(plugin.state);
    expect(logger.entries).toEqual([]);
  });

  it("records and logs the error when an active getCurrentUser read rejects", async () => {
    const { logger, plugin, startRun } = setupPlugin();
    expect(plugin.state).toEqual(state("pristine"));
    const { initP, read } = await startRun();
    const readError = new Error("Auth session lookup failed");
    read.reject(readError);
    await expect(initP).resolves.toBeUndefined();

    expect(plugin.state).toEqual(state("error", null, readError.message));
    expect(logger.entries).toEqual([
      {
        level: "error",
        message: "auth-global-plugin:load-session",
        fields: { error: readError },
      },
    ]);
    expect(logger.entries[0]?.fields?.error).toBe(readError);
  });

  it("ignores obsolete callbacks and late results across cleanup and restart", async () => {
    const { auth, cancelRun, logger, plugin, startRun } = setupPlugin();
    const first = await startRun();
    await cancelRun(first.initP);
    expect(first.unsubscribe).toHaveBeenCalledTimes(1);
    first.listener(localUser);
    expect(plugin.state).toMatchObject({ isSignedIn: false, userId: null });

    const second = await startRun();
    expect(second.unsubscribe).not.toHaveBeenCalled();
    first.listener(localUser);
    first.read.resolve(localUser);
    await Promise.allSettled([first.read.promise]);
    expect(plugin.state).toEqual(state("running"));

    second.read.resolve(prodUser);
    await second.initP;
    first.listener(null);
    expect(plugin.state).toEqual(state("success", prodUser));

    await auth.signOut();
    expect(plugin.state).toEqual(state("success"));
    expect(logger.entries).toEqual([]);
  });

  it("ignores late rejections from obsolete reads across cleanup and restart", async () => {
    const { cancelRun, logger, plugin, startRun } = setupPlugin();
    const first = await startRun();
    await cancelRun(first.initP);

    const second = await startRun();
    first.read.reject(new Error("Obsolete session read failed"));
    await Promise.allSettled([first.read.promise]);
    expect(plugin.state).toEqual(state("running"));
    await cancelRun(second.initP);

    const third = await startRun();
    third.read.resolve(localUser);
    await third.initP;
    second.read.reject(new Error("Obsolete read failed after restart"));
    await Promise.allSettled([second.read.promise]);
    expect(plugin.state).toEqual(state("success", localUser));
    expect(logger.entries).toEqual([]);
  });
});
