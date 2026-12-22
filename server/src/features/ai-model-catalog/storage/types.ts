import type { AiIqCatalog } from "@app/common/features/ai-runtime/model-capabilities";
import type { OpenRouterModelCatalogEntry } from "@app/common/features/ai-chat/types";

export interface AIModelCatalogStorageInterface {
  hasModelCatalogs(): Promise<boolean>;
  replaceAiIqCatalog(params: {
    catalog: AiIqCatalog;
    refreshedAt: string;
  }): Promise<void>;
  replaceOpenRouterModels(params: {
    models: OpenRouterModelCatalogEntry[];
    refreshedAt: string;
  }): Promise<number>;
}
