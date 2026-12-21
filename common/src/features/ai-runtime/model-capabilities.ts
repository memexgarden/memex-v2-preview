import type { AiRuntimeJsonObject } from './json'

export const AI_IQ_MODELS_URL = 'https://www.aiiq.org/api/v1/models'

export interface AiIqModel extends AiRuntimeJsonObject {
    id: string
    name: string
    provider: string
    providerTier: number
    modelType: string
    generationOffset: number | null
    releaseDate: string | null
    iq: number | null
    rank: number | null
    dimensions: AiRuntimeJsonObject
    iqCoverage: AiRuntimeJsonObject | null
    updatedAt: string
}

export interface AiIqCatalog {
    apiVersion: string
    methodologyVersion: string
    updatedAt: string
    models: AiIqModel[]
}

export function isJsonObject(value: unknown): value is AiRuntimeJsonObject {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

export function parseAiIqCatalog(value: unknown): AiIqCatalog {
    if (
        !isJsonObject(value) ||
        typeof value.apiVersion !== 'string' ||
        typeof value.methodologyVersion !== 'string' ||
        typeof value.updatedAt !== 'string' ||
        !Number.isFinite(Date.parse(value.updatedAt)) ||
        !Array.isArray(value.models)
    )
        throw new Error('AI IQ returned an invalid model catalog')
    const updatedAt = value.updatedAt
    const models = value.models.flatMap((model): AiIqModel[] => {
        if (
            !isJsonObject(model) ||
            typeof model.id !== 'string' ||
            typeof model.name !== 'string' ||
            typeof model.provider !== 'string' ||
            typeof model.providerTier !== 'number' ||
            !Number.isFinite(model.providerTier) ||
            model.providerTier > 0
        )
            return []
        // Classification can precede benchmark results for a newly released model.
        return [
            {
                ...model,
                id: model.id,
                name: model.name,
                provider: model.provider,
                providerTier: model.providerTier,
                modelType:
                    typeof model.modelType === 'string'
                        ? model.modelType
                        : 'unknown',
                generationOffset:
                    typeof model.generationOffset === 'number'
                        ? model.generationOffset
                        : null,
                releaseDate:
                    typeof model.releaseDate === 'string'
                        ? model.releaseDate
                        : null,
                iq: typeof model.iq === 'number' ? model.iq : null,
                rank: typeof model.rank === 'number' ? model.rank : null,
                dimensions: isJsonObject(model.dimensions)
                    ? model.dimensions
                    : {},
                iqCoverage: isJsonObject(model.iqCoverage)
                    ? model.iqCoverage
                    : null,
                updatedAt:
                    typeof model.updatedAt === 'string'
                        ? model.updatedAt
                        : updatedAt,
            },
        ]
    })
    if (!models.length) throw new Error('AI IQ returned no classified models')
    return {
        apiVersion: value.apiVersion,
        methodologyVersion: value.methodologyVersion,
        updatedAt: value.updatedAt,
        models,
    }
}
