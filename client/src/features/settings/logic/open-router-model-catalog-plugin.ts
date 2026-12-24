import { Effect, Fiber } from "effect";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";

const OPENROUTER_CATALOG_CACHE_MS = 5 * 60 * 1000;

interface OpenRouterModelCatalogDeps {
  services: {
    cloudFunctions: Pick<
      BackgroundModuleDeps["services"]["cloudFunctions"],
      "callFunction"
    >;
  };
  storage: {
    aiModelCatalog: Pick<
      BackgroundModuleDeps["storage"]["aiModelCatalog"],
      "listAvailableOpenRouterModels"
    >;
  };
}

/** The OpenRouter model catalog of the settings Background Logic, with its cache. */
export class OpenRouterModelCatalogPlugin extends LogicPlugin<
  OpenRouterModelCatalogDeps,
  Record<string, never>
> {
  private readonly modelsById = new Map<string, OpenRouterModelSummary>();
  private readonly unavailableModelIds = new Set<string>();
  private readonly modelLoadsById = new Map<string, Promise<void>>();
  private catalogExpiresAt = 0;
  private allModels: OpenRouterModelSummary[] | null = null;
  private allModelsLoad: Promise<OpenRouterModelSummary[]> | null = null;

  constructor(deps: OpenRouterModelCatalogDeps) {
    super({ deps, initialState: {} });
  }

  listModels(
    modelIds?: string[],
    options?: {
      requireTools?: boolean;
    },
    viewer?: AbortSignal,
  ): Promise<OpenRouterModelSummary[]> {
    const owner = this.signal;
    return runCacheRead(
      Effect.gen({ self: this }, function* () {
        const normalizedModelIds = [
          ...new Set(
            (modelIds ?? [])
              .map((modelId) => modelId.trim())
              .filter((modelId) => modelId.length > 0),
          ),
        ];

        // AI chat's full model list is loaded only when its shortlist editor
        // opens, so it reads the tool-capable list without the shared cache.
        if (options?.requireTools) {
          const readModels =
            this.deps.storage.aiModelCatalog.listAvailableOpenRouterModels({
              modelIds:
                normalizedModelIds.length > 0 ? normalizedModelIds : undefined,
              requireTools: true,
            });
          const models = yield* readModels;
          if (models.length > 0 || normalizedModelIds.length > 0) return models;
          // A new installation has no list until someone first needs it.
          const { refreshed } = yield* this.requestRefresh({
            onlyIfMissing: true,
          });
          return refreshed ? yield* readModels : models;
        }
        const now = Date.now();
        if (
          now >= this.catalogExpiresAt &&
          this.allModelsLoad == null &&
          this.modelLoadsById.size === 0
        ) {
          this.allModels = null;
          this.modelsById.clear();
          this.unavailableModelIds.clear();
          this.catalogExpiresAt = now + OPENROUTER_CATALOG_CACHE_MS;
        }
        if (normalizedModelIds.length === 0) {
          if (this.allModels) return this.allModels;
          if (!this.allModelsLoad) {
            this.allModelsLoad = this.loadAllModels(owner);
          }
          const all = this.allModelsLoad;
          return yield* cacheRead(() => all);
        }
        if (this.allModels != null) {
          return this.getCachedModels(normalizedModelIds);
        }
        if (this.allModelsLoad != null) {
          const all = this.allModelsLoad;
          yield* cacheRead(() => all);
          return this.getCachedModels(normalizedModelIds);
        }
        const pendingLoads = new Set<Promise<void>>();
        const modelIdsToLoad: string[] = [];
        for (const modelId of normalizedModelIds) {
          const pendingLoad = this.modelLoadsById.get(modelId);
          if (pendingLoad != null) {
            pendingLoads.add(pendingLoad);
          } else if (
            !this.modelsById.has(modelId) &&
            !this.unavailableModelIds.has(modelId)
          ) {
            modelIdsToLoad.push(modelId);
          }
        }
        if (modelIdsToLoad.length > 0) {
          const load = this.loadModelsById(modelIdsToLoad);
          for (const modelId of modelIdsToLoad) {
            this.modelLoadsById.set(modelId, load);
          }
          pendingLoads.add(load);
        }
        yield* cacheRead(() => Promise.all(pendingLoads));
        return this.getCachedModels(normalizedModelIds);
      }),
      viewer ?? owner,
    );
  }

  async refresh(): Promise<void> {
    await runCacheRead(this.requestRefresh({ onlyIfMissing: false }));
  }

  private requestRefresh(input: {
    onlyIfMissing: boolean;
  }): Effect.Effect<{ refreshed: boolean }, unknown> {
    const refresh = cacheRead(() =>
      this.deps.services.cloudFunctions.callFunction(
        "refresh-openrouter-models",
        input,
      ),
    ).pipe(
      Effect.tap(({ refreshed }) =>
        Effect.sync(() => {
          if (refreshed) this.catalogExpiresAt = 0;
        }),
      ),
    );
    // The server finishes the refresh also when the viewer leaves, so the
    // cache must then expire too. Only the wait of the viewer stops.
    return Effect.forkDetach(refresh, { startImmediately: true }).pipe(
      Effect.flatMap(Fiber.join),
    );
  }

  private loadAllModels(owner: AbortSignal): Promise<OpenRouterModelSummary[]> {
    const load = runCacheRead(
      this.deps.storage.aiModelCatalog.listAvailableOpenRouterModels().pipe(
        Effect.map((models) => {
          this.allModels = models;
          this.cacheModels(models);
          return models;
        }),
      ),
      owner,
    ).finally(() => {
      if (this.allModelsLoad === load) this.allModelsLoad = null;
    });
    return load;
  }

  private loadModelsById(modelIds: string[]): Promise<void> {
    const load = runCacheRead(
      this.deps.storage.aiModelCatalog
        .listAvailableOpenRouterModels({ modelIds })
        .pipe(
          Effect.map((models) => {
            this.cacheModels(models);
            const returnedModelIds = new Set(models.map((model) => model.id));
            for (const modelId of modelIds) {
              if (!returnedModelIds.has(modelId))
                this.unavailableModelIds.add(modelId);
            }
          }),
        ),
      this.signal,
    ).finally(() => {
      for (const id of modelIds) {
        if (this.modelLoadsById.get(id) === load)
          this.modelLoadsById.delete(id);
      }
    });
    return load;
  }

  private cacheModels(models: OpenRouterModelSummary[]): void {
    for (const model of models) {
      this.modelsById.set(model.id, model);
      this.unavailableModelIds.delete(model.id);
    }
  }

  private getCachedModels(modelIds: string[]): OpenRouterModelSummary[] {
    return modelIds.flatMap((modelId) => {
      const model = this.modelsById.get(modelId);
      return model == null ? [] : [model];
    });
  }
}
