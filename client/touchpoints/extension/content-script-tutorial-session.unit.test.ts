import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
import { settle } from "@/features/auth/utils/test-auth-background";
import { setupAuthAccounts } from "@/features/auth/utils/test-auth-accounts";
import { TutorialBackgroundLogic } from "@/features/tutorial/logic/tutorial-background-logic";
import { startTutorialSession } from "./content-script-tutorial-session";

/**
 * The real auth and tutorial Logic with the test database. Only the servers are
 * doubles: `initialize-user` stores the entries of the account of its token.
 */
async function setup() {
  const accounts = await setupAuthAccounts();
  const { authService, guest, logic, outside, sql } = accounts;
  await sql.query(
    "delete from public.user_public_profiles where user_id = $1",
    [guest.user.id],
  );
  const functions = outside.deps.services.cloudFunctions;
  const answer = functions.call as (
    name: string,
    input: unknown,
    options?: { accessToken?: string },
  ) => Promise<unknown>;
  functions.call = (async (...request: Parameters<typeof answer>) => {
    const result = await answer(...request);
    const [name, , options] = request;
    if (
      name === "initialize-user" &&
      options?.accessToken === guest.access_token
    ) {
      await sql.query(
        "insert into public.user_public_profiles (user_id, display_name) values ($1, 'Guest')",
        [guest.user.id],
      );
    }
    return result;
  }) as typeof functions.call;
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
    storedEntries: async () => {
      const { rows } = await sql.query<{ display_name: string }>(
        "select display_name from public.user_public_profiles where user_id = $1",
        [guest.user.id],
      );
      return rows.map((row) => row.display_name);
    },
  };
}

it("opens a guest session with its user entries", async () => {
  const t = await setup();

  await t.start();

  expect((await t.usedAccounts()).session).toBe(t.guest.user.id);
  expect(await t.storedEntries()).toEqual(["Guest"]);
  expect(t.isConfirmed()).toBe(true);
  expect(t.logError).not.toHaveBeenCalled();
}, 30_000);

it("keeps and confirms the session when the user entries cannot be made", async () => {
  const t = await setup();
  const error = new Error("offline");
  t.outside.failures.set("function.initialize-user", error);

  await t.start();

  expect((await t.usedAccounts()).session).toBe(t.guest.user.id);
  expect(await t.storedEntries()).toEqual([]);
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
  expect(await t.storedEntries()).toEqual([]);
  expect(t.isConfirmed()).toBe(false);
  expect(t.logError).toHaveBeenCalledOnce();
}, 30_000);
