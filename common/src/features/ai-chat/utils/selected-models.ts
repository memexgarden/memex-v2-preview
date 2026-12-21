import {
    DEFAULT_AI_CHAT_SELECTED_MODEL_IDS,
    type AIChatSelectedModel,
    type AIChatSelectedModelsMode,
    type OpenRouterModelSummary,
} from '../types'

export {
    normalizeAIChatSelectedModelsMode,
    normalizeAIChatFavoriteModelIds,
    normalizeAIChatModelSpeed,
} from '../types'

export interface AIChatSelectedModelsConfig {
    selectedModels: AIChatSelectedModel[]
    selectedModelsMode?: AIChatSelectedModelsMode
}

export function getEffectiveAIChatSelectedModels(
    config: AIChatSelectedModelsConfig,
): AIChatSelectedModel[] {
    return config.selectedModelsMode === 'custom'
        ? config.selectedModels
        : DEFAULT_AI_CHAT_SELECTED_MODEL_IDS.map((id) => ({ id }))
}

export function getEffectiveAIChatSelectedModelsFromCatalog(params: {
    config: AIChatSelectedModelsConfig
    availableModels: OpenRouterModelSummary[]
}): AIChatSelectedModel[] {
    const availableModelsById = new Map(
        params.availableModels.map((model) => [model.id, model]),
    )

    return getEffectiveAIChatSelectedModels(params.config).map((model) => {
        const availableModel = availableModelsById.get(model.id)
        if (!availableModel) {
            return model
        }

        return getAIChatSelectedModelFromCatalogSummary(availableModel)
    })
}

export function getAIChatSelectedModelFromCatalogSummary(
    model: OpenRouterModelSummary,
): AIChatSelectedModel {
    return {
        id: model.id,
        provider: model.provider,
        name: model.name,
        contextWindowTokens: model.contextWindowTokens,
        inputPricePerMillion: model.inputPricePerMillion,
        outputPricePerMillion: model.outputPricePerMillion,
        supportsThinking: model.supportsThinking,
    }
}
