// @vitest-environment happy-dom
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import {
  authUser,
  createAuthBackground,
} from "@/features/auth/utils/test-auth-background";
import { lazyBackgroundModule } from "@/features/core/live/background-worker/lazy-module";
import type { BackgroundModules } from "@/features/core/live/background-worker/types";
import { ErrorHandlingBackgroundLogic } from "@/features/error-handling/logic/error-handling-background-logic";
import { makePageInteractionsRpc } from "@/features/page-interactions/logic/test-page-interactions-rpc";
import { initializeModules } from "./initialize-web-modules";

/**
 * The real modules for the account, for saves and for errors. Only their
 * outside services are fakes. `replayedFor` has each account whose waiting
 * saves were read.
 */
function createModules(extra: Record<string, unknown> = {}) {
  const auth = createAuthBackground({ signedInAs: authUser("reader-a") });
  const saves = makePageInteractionsRpc();
  saves.getCurrentUser.mockImplementation(async () => auth.server.authUser);
  const captureError = vi.fn();
  const errorHandling = new ErrorHandlingBackgroundLogic({
    services: { errorHandling: { captureError } },
  } as never);
  onTestFinished(async () => {
    await saves.logic.cleanup();
    await errorHandling.cleanup();
  });

  const modules = {
    auth: auth.logic,
    pageInteractions: saves.logic,
    ...extra,
    errorHandling,
  } as unknown as BackgroundModules;
  const reports: [string, string][] = [];
  return {
    auth,
    saves,
    errorHandling,
    captureError,
    reports,
    replayedFor: saves.outbox.reads,
    open: (uid: string) => {
      auth.server.authUser = authUser(uid);
      return runBoundaryEffect(
        initializeModules(modules, uid, (error, context) => {
          reports.push([(error as Error).message, context]);
        }),
      );
    },
  };
}

/** The auth client of the browser refuses its first listener. */
function failFirstAuthStart({ deps }: ReturnType<typeof createAuthBackground>) {
  const { auth } = deps.services;
  const listen = auth.onAuthStateChanged;
  auth.onAuthStateChanged = () => {
    auth.onAuthStateChanged = listen;
    throw new Error("storage blocked");
  };
}

it("starts the modules for the next user when the start for the first one failed", async () => {
  const { auth, open, replayedFor } = createModules();
  failFirstAuthStart(auth);

  const [first, second] = await Promise.allSettled([
    open("reader-a"),
    open("reader-b"),
  ]);

  expect(first).toMatchObject({ reason: new Error("storage blocked") });
  expect(second.status).toBe("fulfilled");
  await vi.waitFor(() => expect(replayedFor).toContain("reader-b"));
});

it("skips a user that a newer one replaced during the wait", async () => {
  const { auth, open } = createModules();
  // Each start asks the auth client again, because it refuses every listener.
  const listen = vi.fn(() => {
    throw new Error("storage blocked");
  });
  auth.deps.services.auth.onAuthStateChanged = listen;

  const starts = await Promise.allSettled([
    open("reader-a"),
    open("reader-b"),
    open("reader-c"),
  ]);

  expect(starts.map(({ status }) => status)).toEqual([
    "rejected",
    "fulfilled",
    "rejected",
  ]);
  expect(listen).toHaveBeenCalledTimes(2);
});

it("tries a user again whose first start failed", async () => {
  const { auth, open, replayedFor } = createModules();
  failFirstAuthStart(auth);

  await expect(open("reader-a")).rejects.toThrow("storage blocked");
  await open("reader-a");
  await vi.waitFor(() => expect(replayedFor).toContain("reader-a"));
});

it("reads the waiting saves again only for another user", async () => {
  const { open, replayedFor } = createModules();
  await open("reader-a");
  await vi.waitFor(() => expect(replayedFor).toEqual(["reader-a"]));
  await open("reader-a");
  await open("reader-b");

  await vi.waitFor(() => expect(replayedFor).toContain("reader-b"));
  expect(replayedFor).toEqual(["reader-a", "reader-b"]);
});

it("reads the waiting saves of a user who signs in during the replay for another one", async () => {
  const { open, replayedFor, saves } = createModules();
  const { storage } = saves.outbox;
  const { claimSaveRequests } = storage;
  const read = Promise.withResolvers<void>();
  storage.claimSaveRequests = (params) =>
    claimSaveRequests(params).pipe(
      Effect.tap(() =>
        params.userId === "reader-a"
          ? Effect.promise(() => read.promise)
          : Effect.void,
      ),
    );
  await open("reader-a");
  await vi.waitFor(() => expect(replayedFor).toEqual(["reader-a"]));

  await open("reader-b");
  read.resolve();

  await vi.waitFor(() => expect(replayedFor).toContain("reader-b"));
  expect(replayedFor).toEqual(["reader-a", "reader-b"]);
});

it("reports a module that fails to start, and starts the others", async () => {
  const captureChunk = vi.fn();
  // The real wrapper of an on-demand module reports its own failure.
  const { module: twitter } = lazyBackgroundModule(
    { captureError: captureChunk },
    async () => {
      throw new Error("chunk");
    },
    {},
    { initializeOnBoot: true },
  );
  const page = createModules({ twitter });
  Object.assign(page.saves.browser, {
    onTabUpdated: () => {
      throw new Error("tabs unavailable");
    },
  });
  await page.open("reader-a");

  expect(page.reports).toEqual([
    ["tabs unavailable", "web-modules:pageInteractions.initialize"],
  ]);
  expect(captureChunk).toHaveBeenCalledOnce();
  const later = new Error("later");
  const options = { errorClass: "yellow" } as const;
  await page.errorHandling.events.emit({
    type: "captureError",
    error: later,
    options,
  });
  expect(page.captureError).toHaveBeenCalledWith(later, options);
});
