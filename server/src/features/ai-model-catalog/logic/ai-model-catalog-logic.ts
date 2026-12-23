import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  BackendServicesModules,
  BackendStorageModules,
} from "../../core/types";
import type {
  AiIqServiceInterface,
  AIModelCatalogLogicInterface,
  ModelCatalogRefreshParams,
  ModelCatalogWorkerServiceInterface,
} from "../types";

const LIST_MODELS_TIMEOUT = "30 seconds";

interface AIModelCatalogLogicDeps {
  // `Pick` lets the function bundler see which services and storages this needs.
  services: Pick<BackendServicesModules, "openRouter"> & {
    aiIq: AiIqServiceInterface;
    modelCatalogWorker: ModelCatalogWorkerServiceInterface;
  };
  storage: Pick<
    BackendStorageModules,
    "aiModelCatalog" | "openRouterCredentials"
  >;
}

const attempt = <A>(run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export class AIModelCatalogLogic
  extends Logic<AIModelCatalogLogicDeps, Record<string, never>>
  implements AIModelCatalogLogicInterface
{
  constructor(deps: AIModelCatalogLogicDeps) {
    super({ deps, initialState: {} });
  }

  requestRefresh(params: {
    userId: string;
    onlyIfMissing: boolean;
  }): Effect.Effect<{ refreshed: boolean }, unknown> {
    const { services, storage } = this.deps;
    return Effect.gen(function* () {
      if (
        params.onlyIfMissing &&
        (yield* attempt(() => storage.aiModelCatalog.hasModelCatalogs()))
      )
        return { refreshed: false };
      if (!services.openRouter.hasApiKey()) {
        const credential = yield* attempt(() =>
          storage.openRouterCredentials.getCredentialStatus(params.userId),
        );
        if (!credential.valid) return { refreshed: false };
      }
      yield* services.modelCatalogWorker.refresh({ userId: params.userId });
      return { refreshed: true };
    });
  }

  requestClassRefresh(params: {
    userId: string;
  }): Effect.Effect<void, unknown> {
    return this.deps.services.modelCatalogWorker.refresh({
      userId: params.userId,
      classesOnly: true,
    });
  }

  refreshCatalogs(
    params: ModelCatalogRefreshParams & { refreshedAt: string },
  ): Effect.Effect<
    { updatedModelCount: number; refreshedAt: string },
    unknown
  > {
    const { services, storage } = this.deps;
    const { refreshedAt } = params;
    if (params.classesOnly)
      return attempt((signal) => services.aiIq.listModels(signal)).pipe(
        Effect.flatMap((catalog) =>
          attempt(() =>
            storage.aiModelCatalog.replaceAiIqCatalog({ catalog, refreshedAt }),
          ),
        ),
        Effect.as({ updatedModelCount: 0, refreshedAt }),
      );
    return Effect.gen({ self: this }, function* () {
      const apiKey = yield* this.userKeyWithoutInstanceKey(params.userId);
      const [models, catalog] = yield* Effect.all(
        [
          attempt(async (signal) => {
            if (!services.openRouter.listModelCatalogEntries)
              throw new Error(
                "OpenRouter model catalog listing is unavailable",
              );
            return services.openRouter.listModelCatalogEntries({
              apiKey,
              signal,
              sort: "most-popular",
            });
          }).pipe(
            Effect.timeoutOrElse({
              duration: LIST_MODELS_TIMEOUT,
              orElse: () =>
                Effect.fail(new Error("OpenRouter did not answer in time")),
            }),
          ),
          attempt((signal) => services.aiIq.listModels(signal)),
        ],
        { concurrency: "unbounded" },
      );
      yield* attempt(() =>
        storage.aiModelCatalog.replaceAiIqCatalog({ catalog, refreshedAt }),
      );
      const updatedModelCount = yield* attempt(() =>
        storage.aiModelCatalog.replaceOpenRouterModels({ models, refreshedAt }),
      );
      return { updatedModelCount, refreshedAt };
    });
  }

  private userKeyWithoutInstanceKey(
    userId: string,
  ): Effect.Effect<string | undefined, unknown> {
    const { services, storage } = this.deps;
    if (services.openRouter.hasApiKey()) return Effect.succeed(undefined);
    return attempt(() =>
      storage.openRouterCredentials.getCredentialForDispatch(userId),
    ).pipe(
      Effect.flatMap(({ apiKey }) =>
        apiKey
          ? Effect.succeed(apiKey)
          : Effect.fail(new Error("Connect OpenRouter to refresh its models")),
      ),
    );
  }
}
