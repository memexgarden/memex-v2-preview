import { Effect } from "effect";
import type { BackgroundContextType } from "@/features/core/live/background-worker/types";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";

/** Starts each named module. A module that fails does not stop the others. */
export function initializeBackgroundModules({
  context,
  names,
}: {
  context: Pick<BackgroundContextType, "modules" | "services">;
  names?: readonly string[];
}): Effect.Effect<void> {
  const selectedModules = Object.entries(context.modules).filter(([name]) =>
    names ? names.includes(name) : name !== "auth",
  );
  return Effect.forEach(
    selectedModules,
    ([name, module]) =>
      cacheRead(async () => module.initialize()).pipe(
        Effect.catch((error) =>
          Effect.sync(() =>
            context.services.errorHandling.captureError(error, {
              context: `background:initialize:${name}`,
              errorClass: "red",
            }),
          ),
        ),
      ),
    { concurrency: "unbounded", discard: true },
  );
}

/**
 * Starts the modules for each account that signs in, and names the account in
 * the error reports. The newest sign-in or sign-out wins.
 */
export function followBackgroundAuthSession(
  context: Pick<BackgroundContextType, "modules" | "services">,
): () => void {
  const { modules, services } = context;
  let startedUserId: string | null = null;
  let newestChange = 0;

  const startModules = (userId: string) =>
    Effect.gen(function* () {
      if (startedUserId === userId) return;
      yield* cacheRead(() => modules.auth.initialize());
      if (startedUserId === userId) return;
      startedUserId = userId;

      yield* initializeBackgroundModules({ context });
      void modules.kindleImport.refreshForCurrentUser();
      void modules.pageInteractions.refreshForCurrentUser();
    });

  return services.auth.onAuthStateChanged((authUser) => {
    const change = ++newestChange;
    if (!authUser) {
      services.errorHandling.setUser(null);
      return;
    }
    return runCacheRead(
      Effect.gen(function* () {
        // The modules finish their start, also when the account changes.
        yield* startModules(authUser.uid);
        if (change !== newestChange) return;
        const user = yield* cacheRead(() => modules.auth.getCurrentUser());
        if (change === newestChange) services.errorHandling.setUser(user);
      }),
    );
  });
}
