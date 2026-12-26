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
  const request = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: (error) => error });
  const logFailure = (log: (error: unknown) => void) =>
    Effect.tapError((error: unknown) => Effect.sync(() => log(error)));
  const setup = request(() => bgModules.tutorial.setupTutorialSession()).pipe(
    logFailure((error) =>
      logger.error("Failed to bootstrap tutorial session", { error }),
    ),
  );
  const initializeUser = request(() => bgModules.auth.refreshIdToken()).pipe(
    Effect.flatMap(({ accessToken }) =>
      request(() => bgModules.auth.initializeUserFn({ accessToken })),
    ),
    logFailure((error) =>
      logger.error("Failed to initialize tutorial user storage entries", {
        error,
      }),
    ),
  );
  const confirmAuth = request(() => bgModules.auth.confirmAuth()).pipe(
    logFailure((error) =>
      logger.error("Failed to confirm tutorial auth", { error }),
    ),
  );
  return setup.pipe(
    Effect.andThen(Effect.ignore(initializeUser)),
    Effect.andThen(Effect.ignore(confirmAuth)),
    Effect.ignore,
  );
}
