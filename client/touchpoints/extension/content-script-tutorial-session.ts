import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";

/** Each failed step is logged. The page starts without a tutorial session then. */
export function startTutorialSession({
  bgModules,
  logger,
}: {
  bgModules: Pick<BackgroundModuleRemoteInterfaces, "auth" | "tutorial">;
  logger: LoggerServiceInterface;
}): Effect.Effect<void> {
  const request = (
    run: () => Promise<unknown>,
    logFailure: (error: unknown) => void,
  ) =>
    Effect.tryPromise({ try: run, catch: (error) => error }).pipe(
      Effect.tapError((error) => Effect.sync(() => logFailure(error))),
    );
  const setup = request(
    () => bgModules.tutorial.setupTutorialSession(),
    (error) => logger.error("Failed to bootstrap tutorial session", { error }),
  );
  const initializeUser = request(
    async () => {
      const { accessToken } = await bgModules.auth.refreshIdToken();
      await bgModules.auth.initializeUserFn({ accessToken });
    },
    (error) =>
      logger.error("Failed to initialize tutorial user storage entries", {
        error,
      }),
  );
  const confirmAuth = request(
    () => bgModules.auth.confirmAuth(),
    (error) => logger.error("Failed to confirm tutorial auth", { error }),
  );
  return setup.pipe(
    Effect.andThen(Effect.ignore(initializeUser)),
    Effect.andThen(Effect.ignore(confirmAuth)),
    Effect.ignore,
  );
}
