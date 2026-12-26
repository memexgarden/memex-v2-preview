import { Effect, Semaphore } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackgroundModules } from "@/features/core/live/background-worker/types";
import { timeDashboardLoadEffect } from "@/features/core/utils/dashboard-load-benchmark";

type ReportModuleError = (error: unknown, context: string) => void;

const startModule = (
  moduleKey: string,
  module: Pick<BackgroundModules[string], "initialize">,
) =>
  Effect.tryPromise({
    try: () => module.initialize(),
    catch: (error) => error,
  }).pipe(timeDashboardLoadEffect(`background-module:${moduleKey}.initialize`));

function initializeForCurrentUser(
  modules: BackgroundModules,
  reportError: ReportModuleError,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    // Initialize auth first to ensure sync completes before other modules initialize
    yield* startModule("auth", modules.auth);

    yield* Effect.forEach(
      Object.entries(modules).filter(([moduleKey]) => moduleKey !== "auth"),
      ([moduleKey, module]) =>
        startModule(moduleKey, module).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              // An on-demand module is no Logic, and reports its own failed start.
              if (module instanceof Logic) {
                reportError(error, `web-modules:${moduleKey}.initialize`);
              }
            }),
          ),
        ),
      { concurrency: "unbounded", discard: true },
    );

    void modules.pageInteractions.refreshForCurrentUser();
  });
}

interface ModuleStart {
  turn: Semaphore.Semaphore;
  /** The user of the newest request, and the user that the modules are for. */
  requestedUid?: string | null;
  readyUid?: string | null;
}

/** One entry for each set of modules: a repeated setup of the page makes new ones. */
const moduleStarts = new WeakMap<BackgroundModules, ModuleStart>();

/**
 * Starts the modules for the signed-in user, one user after the other. A
 * failure for one user does not stop the next one, and a user that was
 * replaced during the wait is skipped.
 */
export function initializeModules(
  modules: BackgroundModules,
  uid: string | null,
  reportError: ReportModuleError,
): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    const start = moduleStarts.get(modules) ?? {
      turn: Semaphore.makeUnsafe(1),
    };
    moduleStarts.set(modules, start);
    start.requestedUid = uid;

    return start.turn.withPermit(
      Effect.gen(function* () {
        if (start.requestedUid !== uid || start.readyUid === uid) return;
        start.readyUid = undefined;
        yield* initializeForCurrentUser(modules, reportError);
        start.readyUid = uid;
      }),
    );
  });
}
