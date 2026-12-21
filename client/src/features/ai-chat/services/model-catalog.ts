import type { OpenRouterModelSummary } from '@app/common/features/ai-chat/types'
import type { AIModelCatalogStorageInterface } from '../storage/model-catalog'

export type AIModelCatalogServiceInterface = AIModelCatalogStorageInterface

export class TestAIModelCatalogService implements AIModelCatalogServiceInterface {
    private models: OpenRouterModelSummary[] = []

    setModels(models: OpenRouterModelSummary[]): void {
        this.models = models
    }

    async listAvailableOpenRouterModels(options?: {
        modelIds?: string[]
    }): Promise<OpenRouterModelSummary[]> {
        const modelIds = new Set(options?.modelIds ?? [])
        return this.models.filter(
            (model) => modelIds.size === 0 || modelIds.has(model.id),
        )
    }
}
