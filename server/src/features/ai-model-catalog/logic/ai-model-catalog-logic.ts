import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  BackendServicesModules,
  BackendStorageModules,
} from "../../core/types";
import { readEffect } from "../../core/utils/read-effect";
import type { AiIqServiceInterface } from "../types";

interface AIModelCatalogLogicDeps {
  services: Pick<BackendServicesModules, "openRouter"> & {
    aiIq: AiIqServiceInterface;
  };
  storage: Pick<BackendStorageModules, "aiModelCatalog">;
}

export class AIModelCatalogLogic extends Logic<
  AIModelCatalogLogicDeps,
  Record<string, never>
> {
  constructor(deps: AIModelCatalogLogicDeps) {
    super({ deps, initialState: {} });
  }

  /**
   * Refreshes the OpenRouter and AI IQ model catalogs. A failed or interrupted
   * read stops the other read and writes nothing. Both writes then finish.
   */
  refreshOpenRouterModelCatalog({
    refreshedAt,
  }: {
    refreshedAt: string;
  }): Effect.Effect<
    { updatedModelCount: number; refreshedAt: string },
    unknown
  > {
    const { openRouter, aiIq } = this.deps.services;
    const { aiModelCatalog } = this.deps.storage;
    return Effect.gen(function* () {
      const [models, catalog] = yield* Effect.all(
        [
          readEffect((signal) => {
            if (!openRouter.listModelCatalogEntries) {
              throw new Error(
                "OpenRouter model catalog listing is unavailable",
              );
            }
            return openRouter.listModelCatalogEntries({
              signal,
              sort: "most-popular",
            });
          }),
          readEffect((signal) => aiIq.listModels(signal)),
        ],
        { concurrency: "unbounded" },
      );
      const updatedModelCount = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          yield* Effect.tryPromise({
            try: () =>
              aiModelCatalog.replaceAiIqCatalog({ catalog, refreshedAt }),
            catch: (error) => error,
          });
          return yield* Effect.tryPromise({
            try: () =>
              aiModelCatalog.replaceOpenRouterModels({ models, refreshedAt }),
            catch: (error) => error,
          });
        }),
      );
      return { updatedModelCount, refreshedAt };
    });
  }
}
