import type { AiIqCatalog } from "@app/common/features/ai-runtime/model-capabilities";

export interface AiIqServiceInterface {
  listModels(signal?: AbortSignal): Promise<AiIqCatalog>;
}

export interface AIModelCatalogLogicInterface {
  /** Refreshes the OpenRouter and AI IQ model catalogs. */
  refreshOpenRouterModelCatalog(params: {
    refreshedAt: string;
    signal?: AbortSignal;
  }): Promise<{ updatedModelCount: number; refreshedAt: string }>;
}
