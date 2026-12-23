import type { OpenRouterModelCatalogEntry } from "@app/common/features/ai-chat/types";

export interface AIModelCatalogStorageInterface {
  hasOpenRouterModels(): Promise<boolean>;
  replaceOpenRouterModels(params: {
    models: OpenRouterModelCatalogEntry[];
    refreshedAt: string;
  }): Promise<number>;
}
