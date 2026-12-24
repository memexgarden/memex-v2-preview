import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { MigrationWorkerContext } from "./migration-worker-context";

export type SaveWork = {
  deps: FunctionHandlerDeps;
  /** Ends when the enrichment and indexing that the saves started have ended. */
  settled: Effect.Effect<void>;
};

/**
 * A save returns before its enrichment and indexing end. Waiting for them
 * bounds how many run at once, and a checkpoint then never covers work that a
 * restart would lose. The function dependencies report a failure of the tasks.
 */
export function createSaveWork(
  context: Pick<MigrationWorkerContext, "createFunctionDeps">,
  userId: string,
): SaveWork {
  const tasks = new Set<Promise<void>>();
  const deps = context.createFunctionDeps(userId, (task) => {
    const ended = task
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => tasks.delete(ended));
    tasks.add(ended);
  });
  return {
    deps,
    settled: Effect.gen(function* () {
      while (tasks.size > 0) yield* Effect.promise(() => Promise.all(tasks));
    }),
  };
}
