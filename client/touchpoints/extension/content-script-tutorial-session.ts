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
  const step = <A>(message: string, run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: (error) => error }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => logger.error(message, { error })),
      ),
    );
  const initializeUser = step(
    "Failed to initialize tutorial user storage entries",
    async () => {
      const { accessToken } = await bgModules.auth.refreshIdToken();
      await bgModules.auth.initializeUserFn({ accessToken });
    },
  );
  const confirmAuth = step("Failed to confirm tutorial auth", () =>
    bgModules.auth.confirmAuth(),
  );
  return step("Failed to bootstrap tutorial session", () =>
    bgModules.tutorial.setupTutorialSession(),
  ).pipe(
    Effect.andThen(Effect.ignore(initializeUser)),
    Effect.andThen(Effect.ignore(confirmAuth)),
    Effect.ignore,
  );
}
