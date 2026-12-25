import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { startTutorialSession } from "./content-script-tutorial-session";

function setup() {
  const logger = { error: vi.fn() };
  const tutorial = { setupTutorialSession: vi.fn(async () => undefined) };
  const auth = {
    refreshIdToken: vi.fn(async () => ({ accessToken: "token" })),
    initializeUserFn: vi.fn(async () => undefined),
    confirmAuth: vi.fn(async () => undefined),
  };
  const start = () =>
    Effect.runPromise(
      startTutorialSession({ bgModules: { auth, tutorial }, logger } as never),
    );
  return { auth, logger, start, tutorial };
}

it("confirms the session also when the user entries cannot be made", async () => {
  const { auth, logger, start } = setup();
  const error = new Error("offline");
  auth.initializeUserFn.mockRejectedValueOnce(error);

  await start();

  expect(auth.initializeUserFn).toHaveBeenCalledWith({ accessToken: "token" });
  expect(auth.confirmAuth).toHaveBeenCalledOnce();
  expect(logger.error).toHaveBeenCalledExactlyOnceWith(
    "Failed to initialize tutorial user storage entries",
    { error },
  );
});

it("starts the page without a session when the tutorial has none", async () => {
  const { auth, logger, start, tutorial } = setup();
  tutorial.setupTutorialSession.mockRejectedValueOnce(new Error("offline"));

  await start();

  expect(auth.refreshIdToken).not.toHaveBeenCalled();
  expect(auth.confirmAuth).not.toHaveBeenCalled();
  expect(logger.error).toHaveBeenCalledOnce();
});
