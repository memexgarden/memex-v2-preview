import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendServicesModules } from "../../core/services/types";
import type { BackendStorageModules } from "../../core/storage/types";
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

  /** Refreshes the OpenRouter and AI IQ model catalogs. */
  async refreshOpenRouterModelCatalog(params: {
    refreshedAt: string;
    signal?: AbortSignal;
  }): Promise<{ updatedModelCount: number; refreshedAt: string }> {
    if (!this.deps.services.openRouter.listModelCatalogEntries) {
      throw new Error("OpenRouter model catalog listing is unavailable");
    }

    const [models, capabilities] = await Promise.all([
      this.deps.services.openRouter.listModelCatalogEntries({
        signal: params.signal,
        sort: "most-popular",
      }),
      this.deps.services.aiIq.listModels(params.signal),
    ]);
    await this.deps.storage.aiModelCatalog.replaceAiIqCatalog({
      catalog: capabilities,
      refreshedAt: params.refreshedAt,
    });
    const updatedModelCount =
      await this.deps.storage.aiModelCatalog.replaceOpenRouterModels({
        models,
        refreshedAt: params.refreshedAt,
      });

    return {
      updatedModelCount,
      refreshedAt: params.refreshedAt,
    };
  }
}
