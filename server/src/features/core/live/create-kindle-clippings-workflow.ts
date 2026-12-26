import { runBoundaryEffect } from "../utils/boundary-effect";
import { getKindleClippingsLogic } from "./workflow-logic-caches";
import type { KindleClippingsWorkflow } from "../handlers/types";

export function createKindleClippingsWorkflow(
  services: Parameters<typeof getKindleClippingsLogic>[0],
): KindleClippingsWorkflow {
  const kindleClippings = getKindleClippingsLogic(services);

  return {
    enrichBooks: (payload, deps) =>
      runBoundaryEffect(
        kindleClippings.enrichBooks({
          payload,
          userId: deps.userId,
          saveBatch: (batch) =>
            deps.pageInteractionsRuntimeWorkflow.saveContentBatch({
              payload: batch,
              deps,
            }),
          logger: deps.services.logger,
          backgroundTaskTracker: deps.backgroundTaskTracker,
        }),
      ),
  };
}
