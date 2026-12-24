import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendSentryServiceInterface } from "~/features/error-handling/types";
import type { ContentBodyStorageInterface } from "../types";
import type { ContentBodyMaintenanceStorage } from "../storage/content-body-maintenance-storage";

export interface ContentBodyMaintenanceDeps {
  contentBodies: ContentBodyStorageInterface;
  maintenance: ContentBodyMaintenanceStorage;
  sentry: BackendSentryServiceInterface;
}

export interface ContentBodyCleanupPassResult {
  removed: number;
  failed: number;
}

// Removes objects from the content-bodies bucket once no metadata references
// them (a body was replaced or its entity deleted). The database re-checks the
// owning entity when it hands out a path, so referenced objects stay. Paths
// whose removal fails go back on the queue.
export class ContentBodyCleanupLogic extends Logic<
  ContentBodyMaintenanceDeps,
  Record<string, never>
> {
  constructor(deps: ContentBodyMaintenanceDeps) {
    super({ deps, initialState: {} });
  }

  /** Removes all due objects. Interruption lets the current batch finish. */
  removeDueBodies(params: {
    batchSize: number;
  }): Effect.Effect<ContentBodyCleanupPassResult, unknown> {
    const result: ContentBodyCleanupPassResult = { removed: 0, failed: 0 };
    const removeBatch = Effect.uninterruptible(
      Effect.tryPromise({
        try: () => this.removeBatch(params.batchSize),
        catch: (error) => error,
      }),
    );
    return Effect.gen(function* () {
      while (true) {
        const batch = yield* removeBatch;
        result.removed += batch.removed;
        result.failed += batch.failed;
        if (batch.removed === 0 || batch.failed > 0) return result;
      }
    });
  }

  private removeBatch(limit: number): Promise<ContentBodyCleanupPassResult> {
    return this.deps.maintenance.processDeletionBatch({
      limit,
      onClientError: (error) => {
        this.deps.sentry.captureException(error, {
          context: "content-bodies.cleanup.database",
        });
      },
      remove: async (paths) => {
        try {
          await this.deps.contentBodies.removeBodies(paths);
          return true;
        } catch (error) {
          this.deps.sentry.captureException(error, {
            context: "content-bodies.cleanup",
            extras: { pathCount: paths.length },
          });
          return false;
        }
      },
    });
  }
}
