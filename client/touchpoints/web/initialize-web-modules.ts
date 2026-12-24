import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { BackgroundModules } from "@/features/core/live/background-worker/types";
import { timeDashboardLoad } from "@/features/core/utils/dashboard-load-benchmark";

type ReportModuleError = (error: unknown, context: string) => void;

const startModule = (
  moduleKey: string,
  module: Pick<BackgroundModules[string], "initialize">,
) =>
  Effect.tryPromise({
    try: () =>
      timeDashboardLoad(`background-module:${moduleKey}.initialize`, () =>
        module.initialize(),
      ),
    catch: (error) => error,
  });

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

interface Initialization {
  uid: string | null;
  finished: Promise<void>;
}

/** One entry for each set of modules: a repeated setup of the page makes new ones. */
const initializations = new WeakMap<
  BackgroundModules,
  { lastUid?: string | null; newest?: Initialization }
>();

/**
 * Starts the modules for the signed-in user, one user after the other. A
 * failure for one user does not stop the next one, and a user that was
 * replaced during the wait is skipped.
 */
export function initializeModules(
  modules: BackgroundModules,
  uid: string | null,
  reportError: ReportModuleError,
): Promise<void> {
  const state = initializations.get(modules) ?? {};
  initializations.set(modules, state);
  const previous = state.newest;
  if (previous?.uid === uid) {
    return previous.finished;
  }
  if (previous == null && state.lastUid === uid) {
    return Promise.resolve();
  }

  const initialization: Initialization = { uid, finished: Promise.resolve() };
  state.newest = initialization;
  const isNewest = () => state.newest === initialization;
  initialization.finished = runBoundaryEffect(
    Effect.gen(function* () {
      if (previous) {
        // The caller for the previous user gets its failure.
        yield* Effect.promise(() => previous.finished.catch(() => undefined));
      }
      if (!isNewest() || state.lastUid === uid) {
        return;
      }
      yield* initializeForCurrentUser(modules, reportError);
      state.lastUid = uid;
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (isNewest()) state.newest = undefined;
        }),
      ),
    ),
  );
  return initialization.finished;
}
