import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";

const OPENROUTER_CATALOG_CACHE_MS = 5 * 60 * 1000;

interface OpenRouterModelCatalogDeps {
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

  async listModels(
    modelIds?: string[],
    options?: {
      requireTools?: boolean;
    },
  ): Promise<OpenRouterModelSummary[]> {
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
      return this.deps.storage.aiModelCatalog.listAvailableOpenRouterModels({
        modelIds:
          normalizedModelIds.length > 0 ? normalizedModelIds : undefined,
        requireTools: true,
      });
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
      return this.loadAllModels();
    }
    if (this.allModels != null) {
      return this.getCachedModels(normalizedModelIds);
    }
    if (this.allModelsLoad != null) {
      await this.allModelsLoad;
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
    await Promise.all(pendingLoads);
    return this.getCachedModels(normalizedModelIds);
  }

  private async loadAllModels(): Promise<OpenRouterModelSummary[]> {
    if (this.allModels != null) {
      return this.allModels;
    }
    if (this.allModelsLoad == null) {
      this.allModelsLoad = this.fetchAllModels();
    }
    try {
      return await this.allModelsLoad;
    } finally {
      this.allModelsLoad = null;
    }
  }

  private async fetchAllModels(): Promise<OpenRouterModelSummary[]> {
    const models =
      await this.deps.storage.aiModelCatalog.listAvailableOpenRouterModels();
    this.allModels = models;
    this.cacheModels(models);
    return models;
  }

  private async loadModelsById(modelIds: string[]): Promise<void> {
    try {
      const models =
        await this.deps.storage.aiModelCatalog.listAvailableOpenRouterModels({
          modelIds,
        });
      this.cacheModels(models);
      const returnedModelIds = new Set(models.map((model) => model.id));
      for (const modelId of modelIds) {
        if (!returnedModelIds.has(modelId)) {
          this.unavailableModelIds.add(modelId);
        }
      }
    } finally {
      for (const modelId of modelIds) {
        this.modelLoadsById.delete(modelId);
      }
    }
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
