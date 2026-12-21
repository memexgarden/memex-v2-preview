import type { OpenRouterModelCatalogEntry } from '@app/common/features/ai-chat/types'

function parsePriceToPerMillion(value: unknown): number {
    const parsed =
        typeof value === 'string' || typeof value === 'number'
            ? Number(value)
            : Number.NaN

    if (!Number.isFinite(parsed)) {
        return 0
    }

    return parsed * 1_000_000
}

function hasDisplayableModelPricing(model: {
    pricing?: {
        prompt?: unknown
        completion?: unknown
    }
}): boolean {
    const promptPrice =
        typeof model.pricing?.prompt === 'string' ||
        typeof model.pricing?.prompt === 'number'
            ? Number(model.pricing.prompt)
            : Number.NaN
    const completionPrice =
        typeof model.pricing?.completion === 'string' ||
        typeof model.pricing?.completion === 'number'
            ? Number(model.pricing.completion)
            : Number.NaN

    return (
        (!Number.isFinite(promptPrice) || promptPrice >= 0) &&
        (!Number.isFinite(completionPrice) || completionPrice >= 0)
    )
}

function parsePositiveNumber(value: unknown): number | undefined {
    const parsed =
        typeof value === 'string' || typeof value === 'number'
            ? Number(value)
            : Number.NaN

    if (!Number.isFinite(parsed) || parsed <= 0) {
        return undefined
    }

    return parsed
}

function parseOpenRouterBenchmarkElo(value: unknown): number | undefined {
    if (
        value == null ||
        typeof value !== 'object' ||
        !('design_arena' in value)
    ) {
        return undefined
    }

    const designArena = (value as { design_arena?: unknown }).design_arena
    if (!Array.isArray(designArena)) {
        return undefined
    }

    const eloValues = designArena
        .map((entry) =>
            entry != null && typeof entry === 'object' && 'elo' in entry
                ? Number((entry as { elo?: unknown }).elo)
                : Number.NaN,
        )
        .filter(Number.isFinite)

    if (eloValues.length === 0) {
        return undefined
    }

    return Math.max(...eloValues)
}

function parseStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return []
    }

    return value.filter((item): item is string => typeof item === 'string')
}

export type OpenRouterModelsApiRecord = Record<string, unknown> & {
    id: string
    name: string
    created?: unknown
    context_length?: unknown
    benchmarks?: unknown
    reasoning?: unknown
    supported_parameters?: unknown
    architecture?: {
        input_modalities?: unknown
        output_modalities?: unknown
    }
    pricing?: {
        prompt?: unknown
        completion?: unknown
    }
}

export function isOpenRouterModelsApiRecord(
    model: unknown,
): model is OpenRouterModelsApiRecord {
    return (
        model != null &&
        typeof model === 'object' &&
        typeof (model as { id?: unknown }).id === 'string' &&
        (model as { id: string }).id.trim().length > 0 &&
        typeof (model as { name?: unknown }).name === 'string' &&
        (model as { name: string }).name.trim().length > 0 &&
        hasDisplayableModelPricing(
            model as { pricing?: { prompt?: unknown; completion?: unknown } },
        )
    )
}

function getOpenRouterModelProvider(modelId: string): string {
    const separatorIndex = modelId.indexOf('/')
    return separatorIndex > 0 ? modelId.slice(0, separatorIndex) : modelId
}

function modelSupportsOpenRouterReasoning(
    model: OpenRouterModelsApiRecord,
): boolean {
    if (model.reasoning != null) {
        return true
    }

    const supportedParameters = parseStringArray(model.supported_parameters)
    return (
        supportedParameters.includes('reasoning') ||
        supportedParameters.includes('include_reasoning')
    )
}

export function mapOpenRouterModelCatalogEntry(
    model: OpenRouterModelsApiRecord,
    index: number,
): OpenRouterModelCatalogEntry {
    return {
        id: model.id,
        provider: getOpenRouterModelProvider(model.id),
        name: model.name,
        inputPricePerMillion: parsePriceToPerMillion(model.pricing?.prompt),
        outputPricePerMillion: parsePriceToPerMillion(
            model.pricing?.completion,
        ),
        supportsThinking: modelSupportsOpenRouterReasoning(model),
        supportsTools: parseStringArray(model.supported_parameters).includes(
            'tools',
        ),
        contextWindowTokens: parsePositiveNumber(model.context_length),
        releaseDateUnixSeconds: parsePositiveNumber(model.created),
        benchmarkElo: parseOpenRouterBenchmarkElo(model.benchmarks),
        popularityRank: index + 1,
        inputModalities: parseStringArray(model.architecture?.input_modalities),
        outputModalities: parseStringArray(
            model.architecture?.output_modalities,
        ),
        rawMetadata: model,
    }
}
