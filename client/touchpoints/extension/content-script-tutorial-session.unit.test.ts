import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { settle } from "@/features/auth/utils/test-auth-background";
import { setupAuthAccounts } from "@/features/auth/utils/test-auth-accounts";
import { TutorialBackgroundLogic } from "@/features/tutorial/logic/tutorial-background-logic";
import { startTutorialSession } from "./content-script-tutorial-session";

/** The real auth and tutorial Logic. Only the servers are doubles. */
async function setup() {
  const accounts = await setupAuthAccounts();
  const { authService, logic, outside } = accounts;
  const tutorial = new TutorialBackgroundLogic({
    services: { auth: authService },
  } as never);
  const logger = new ConsoleLoggerService({ minLevel: "error" });
  const logError = vi.spyOn(logger, "error").mockReturnValue(undefined);
  const start = () =>
    Effect.runPromise(
      startTutorialSession({ bgModules: { auth: logic, tutorial }, logger }),
    );
  // The confirmation ends a sign-in that waits for the page of its provider.
  let isConfirmed = false;
  void logic.requestOAuth("google").then(
    () => (isConfirmed = true),
    () => undefined,
  );
  await settle();
  return {
    ...accounts,
    logError,
    start,
    isConfirmed: () => isConfirmed,
    /** The server makes the user entries, so only the request is visible here. */
    entryRequests: () =>
      outside.trace.filter((entry) =>
        entry.startsWith("function.initialize-user"),
      ),
  };
}

it("opens a guest session and requests its user entries", async () => {
  const t = await setup();

  await t.start();

  expect((await t.usedAccounts()).session).toBe(t.guest.user.id);
  expect(t.entryRequests()).toEqual([
    expect.stringContaining(t.guest.access_token),
  ]);
  expect(t.isConfirmed()).toBe(true);
  expect(t.logError).not.toHaveBeenCalled();
}, 30_000);

it("keeps and confirms the session when the user entries cannot be made", async () => {
  const t = await setup();
  const error = new Error("offline");
  t.outside.failures.set("function.initialize-user", error);

  await t.start();

  expect((await t.usedAccounts()).session).toBe(t.guest.user.id);
  expect(t.isConfirmed()).toBe(true);
  expect(t.logError).toHaveBeenCalledExactlyOnceWith(
    "Failed to initialize tutorial user storage entries",
    { error },
  );
}, 30_000);

it("starts the page without a session when its request fails", async () => {
  const t = await setup();
  const signUp = t.holdNext("sign-up");

  const started = t.start();
  await signUp.reached;
  signUp.fail(new Error("offline"));
  await started;

  expect((await t.usedAccounts()).session).toBeUndefined();
  expect(t.entryRequests()).toEqual([]);
  expect(t.isConfirmed()).toBe(false);
  expect(t.logError).toHaveBeenCalledOnce();
}, 30_000);
