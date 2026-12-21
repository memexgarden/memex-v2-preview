import type { AiIqCatalog } from "@app/common/features/ai-runtime/model-capabilities";

export interface AiIqServiceInterface {
  listModels(signal?: AbortSignal): Promise<AiIqCatalog>;
}
