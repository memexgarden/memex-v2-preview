import type {
    AiProviderConnectionSummary,
    AiRuntimeModel,
    AiRuntimeProvider,
} from './providers'
import type { AiRuntimeTaskPreference } from './executions'
import {
    createProviderRuntimeModelSelectionValue,
    parseProviderRuntimeModelSelectionValue,
} from './model-selection'

export interface ProviderRuntimeModelOption {
    value: string
    provider: AiRuntimeProvider
    modelName: string
}

/**
 * The models a task can run on: those of each connected provider account,
 * except OpenRouter, once per selection value and in connection order.
 */
export function listProviderRuntimeModelOptions(params: {
    connections: readonly AiProviderConnectionSummary[]
    cachedConnections: Record<
        string,
        { availableModels: AiRuntimeModel[] } | undefined
    >
}): ProviderRuntimeModelOption[] {
    return Array.from(
        new Map(
            params.connections.flatMap((connection) => {
                const provider = connection.provider
                if (
                    provider === 'openrouter' ||
                    connection.status !== 'connected'
                ) {
                    return []
                }
                return (
                    params.cachedConnections[connection.id]?.availableModels ??
                    []
                ).map((model) => {
                    const value = createProviderRuntimeModelSelectionValue(
                        provider,
                        model.id,
                    )
                    return [
                        value,
                        { value, provider, modelName: model.name },
                    ] as const
                })
            }),
        ).values(),
    )
}

/**
 * The model selection value of a task's saved model preference, or null when
 * the task uses the provider's default model.
 */
export function getTaskPreferenceModelSelectionValue(
    preference:
        | Pick<AiRuntimeTaskPreference, 'connectionId' | 'modelId'>
        | null
        | undefined,
    connections: readonly AiProviderConnectionSummary[],
): string | null {
    const savedModel = preference?.modelId
        ? parseProviderRuntimeModelSelectionValue(preference.modelId)
        : null
    const savedProvider =
        savedModel?.provider ??
        connections.find(
            (connection) =>
                connection.id === preference?.connectionId &&
                connection.provider !== 'openrouter',
        )?.provider
    return savedProvider &&
        savedProvider !== 'openrouter' &&
        preference?.modelId
        ? createProviderRuntimeModelSelectionValue(
              savedProvider,
              savedModel?.modelId ?? preference.modelId,
          )
        : null
}

export function resolveCatalogModel(
    models: AiRuntimeModel[],
    id?: string | null,
): AiRuntimeModel | undefined {
    if (!id) return undefined
    return (
        models.find((model) => model.id === id) ??
        models.find(
            (model) =>
                Array.isArray(model.metadata?.aliases) &&
                model.metadata.aliases.includes(id),
        )
    )
}
