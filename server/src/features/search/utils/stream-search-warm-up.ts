import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { readEffect } from "../../core/utils/read-effect";
import { normalizeSearchError } from "./search-workflow";
import { warmQdrantLibrary } from "./qdrant-index-warm-up";

const WARM_UP_CONNECTION_TIMEOUT_MS = 2_500;

type WarmUpTarget = "postgrest" | "qdrant" | "library-index";

const warmUpTarget = (
  deps: FunctionHandlerDeps,
  target: WarmUpTarget,
  warmUp: Effect.Effect<void, unknown>,
): Effect.Effect<void> =>
  warmUp.pipe(
    Effect.catch((reason) =>
      Effect.sync(() => {
        const error =
          reason instanceof Error
            ? reason
            : new Error(normalizeSearchError(reason));
        deps.services.logger.warn("[stream-search] Warm-up failed", {
          target,
          error,
        });
        try {
          deps.services?.backendSentry?.captureException(error, {
            context: `stream-search:warm-up:${target}`,
          });
        } catch (captureError) {
          deps.services.logger.warn(
            "[stream-search] Failed to capture warm-up connection error",
            { error: captureError },
          );
        }
      }),
    ),
  );

/**
 * The connections stay open for other requests, so a client that leaves ends
 * only the warm-up of its own library index.
 */
export function warmUpSearchConnections(
  deps: FunctionHandlerDeps,
): Promise<void> {
  const { search, searchQdrant } = deps.storage;
  const options = { timeoutMs: WARM_UP_CONNECTION_TIMEOUT_MS };
  const tasks: Effect.Effect<void>[] = [];
  if (typeof search?.warmConnection === "function") {
    tasks.push(
      warmUpTarget(
        deps,
        "postgrest",
        readEffect(() => search.warmConnection(options)),
      ),
    );
  }
  if (typeof searchQdrant?.warmConnection === "function") {
    tasks.push(
      warmUpTarget(
        deps,
        "qdrant",
        readEffect(() => searchQdrant.warmConnection(options)),
      ),
    );
    const { userId } = deps;
    if (userId && !deps.isServiceRequest) {
      tasks.push(
        warmUpTarget(
          deps,
          "library-index",
          warmQdrantLibrary(searchQdrant, userId, deps.request.signal),
        ),
      );
    }
  }
  return runBoundaryEffect(
    Effect.all(tasks, { concurrency: "unbounded", discard: true }),
  );
}
