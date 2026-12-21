import { AGENT_CHAT_DEFAULT_MODEL_ID } from '@app/common/features/ai-chat/constants'
import type {
    AiRuntimeConnection,
    AiRuntimeJsonObject,
    AiRuntimeModel,
    AiRuntimeProvider,
} from '@app/common/features/ai-runtime'
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from '../common-runtime-values'
import {
    MODEL_PRICING_URL,
    type ModelPrice,
} from './provider-model-catalog-storage'

function priceScore(model: ModelPrice): number | undefined {
    return typeof model.inputPerMillion === 'number' &&
        typeof model.outputPerMillion === 'number'
        ? model.inputPerMillion + model.outputPerMillion
        : undefined
}

export function cachedModelCatalog(
    connection: AiRuntimeConnection,
): AiRuntimeJsonObject {
    const value = connection.metadata?.modelCatalog
    return value && typeof value === 'object' && !Array.isArray(value)
        ? value
        : {}
}

export function cachedModels(
    connection: AiRuntimeConnection,
): AiRuntimeModel[] | null {
    const catalog = cachedModelCatalog(connection)
    if (catalog.version !== 1 || !Array.isArray(catalog.models)) return null
    return catalog.models.filter(
        (entry) =>
            entry != null &&
            typeof entry === 'object' &&
            !Array.isArray(entry) &&
            typeof entry.id === 'string' &&
            typeof entry.name === 'string' &&
            entry.provider === connection.provider,
    ) as unknown as AiRuntimeModel[]
}

function normalizeModelId(value: string): string {
    return value
        .toLowerCase()
        .replace(/^kimi-code\//, 'kimi-')
        .replace(/-\d{8}$|[-_]\d{4}-\d{2}-\d{2}$/, '')
        .replace(/[^a-z0-9]/g, '')
}

export function priceAccountModels(
    models: AiRuntimeModel[],
    prices: ModelPrice[],
    refreshedAt: string,
): AiRuntimeModel[] {
    prices = prices.filter((model) => model.isAvailable)
    const priced = models.map((model): AiRuntimeModel => {
        const metadata = { ...model.metadata }
        for (const key of [
            'priceSource',
            'priceCheckedAt',
            'priceCatalogModelId',
            'priceMatch',
            'inputPricePerMillion',
            'outputPricePerMillion',
            'priceScore',
            'powerTier',
            'powerTierSource',
        ])
            delete metadata[key]
        const unpriced = { ...model, metadata }
        const canonicalId =
            typeof model.metadata?.canonicalModelId === 'string'
                ? model.metadata.canonicalModelId
                : model.id
        let match =
            prices.find(
                (price) =>
                    price.provider === model.provider &&
                    price.modelId === canonicalId,
            ) ??
            prices.find(
                (price) =>
                    price.provider === model.provider &&
                    normalizeModelId(price.modelId) ===
                        normalizeModelId(canonicalId),
            )
        // Claude's advertised family aliases follow the latest model; prefer a native
        // resolved ID, and otherwise label the latest family price explicitly as a proxy.
        let familyAliasProxy = false
        if (
            !match &&
            model.provider === 'claude' &&
            /^[a-z]+$/.test(canonicalId)
        ) {
            match = prices
                .filter(
                    (price) =>
                        price.provider === 'claude' &&
                        price.modelId.startsWith(`claude-${canonicalId}-`),
                )
                .sort(
                    (left, right) =>
                        right.createdAt - left.createdAt ||
                        left.modelId.localeCompare(right.modelId),
                )[0]
            familyAliasProxy = !!match
        }
        if (!match) return unpriced
        const nativeNoThinking = model.metadata?.supportsNoThinking
        return {
            ...unpriced,
            metadata: {
                ...metadata,
                priceSource: MODEL_PRICING_URL,
                priceCheckedAt: refreshedAt,
                priceCatalogModelId: match.id,
                priceMatch: familyAliasProxy
                    ? 'latest_family_alias_proxy'
                    : 'model_id',
                // Equal input/output weighting, consistently across all accounts.
                ...(typeof match.inputPerMillion !== 'number' ||
                typeof match.outputPerMillion !== 'number'
                    ? {}
                    : {
                          inputPricePerMillion: match.inputPerMillion,
                          outputPricePerMillion: match.outputPerMillion,
                          priceScore:
                              match.inputPerMillion + match.outputPerMillion,
                      }),
                contextLength: match.contextLength,
                supportsNoThinking:
                    typeof nativeNoThinking === 'boolean'
                        ? nativeNoThinking
                        : match.supportsNoThinking === true,
                supportedReasoningEfforts:
                    model.metadata?.supportedReasoningEfforts ??
                    match.supportedReasoningEfforts,
            },
        }
    })
    const scores = [
        ...new Set(
            prices.flatMap((model) => {
                const score = priceScore(model)
                return score == null ? [] : [score]
            }),
        ),
    ].sort((a, b) => a - b)
    return priced.map((model) => {
        const score = model.metadata?.priceScore
        if (typeof score !== 'number') return model
        const rank =
            scores.length <= 1 ? 0 : scores.indexOf(score) / (scores.length - 1)
        return {
            ...model,
            metadata: {
                ...model.metadata,
                powerTier:
                    rank < 1 / 3
                        ? 'budget'
                        : rank < 2 / 3
                          ? 'balanced'
                          : 'premium',
                powerTierSource: 'catalog_price_proxy',
            },
        }
    })
}

export function cheapestSummaryModel(
    models: AiRuntimeModel[],
): AiRuntimeModel | undefined {
    return models
        .filter(
            (model) =>
                model.id !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID &&
                model.usesProviderAccountDefault !== true &&
                supportedThinkingLevels(model).length > 0 &&
                typeof model.metadata?.priceScore === 'number',
        )
        .sort(
            (left, right) =>
                Number(left.metadata?.priceScore) -
                    Number(right.metadata?.priceScore) ||
                left.id.localeCompare(right.id),
        )[0]
}

function supportedThinkingLevels(model: AiRuntimeModel | undefined): string[] {
    const efforts = model?.metadata?.supportedReasoningEfforts
    const supported = new Set(
        Array.isArray(efforts)
            ? efforts.flatMap((effort) =>
                  typeof effort === 'string' && effort.trim()
                      ? [effort === 'off' ? 'none' : effort]
                      : [],
              )
            : [],
    )
    if (
        model?.metadata?.supportsNoThinking === true ||
        (model?.supportsThinking === false &&
            model.metadata?.supportsNoThinking !== false)
    )
        supported.add('none')
    if (model?.metadata?.supportsNoThinking === false) supported.delete('none')
    const levels = [
        'none',
        'minimal',
        'low',
        'medium',
        'high',
        'xhigh',
        'max',
        'ultra',
        'on',
    ]
    return levels.filter((level) => supported.has(level))
}

export function resolveModelThinkingLevel(
    model: AiRuntimeModel | undefined,
    requestedLevel: string,
): string | undefined {
    if (requestedLevel === 'auto') return undefined
    const requested = requestedLevel === 'off' ? 'none' : requestedLevel
    const supported = supportedThinkingLevels(model)
    if (supported.includes(requested)) return requested
    const thinkingLevels = supported.filter((level) => level !== 'none')
    // OpenRouter takes every effort and maps one a reasoning model lacks to
    // its nearest, so a model whose catalog entry lists none gets the
    // requested one.
    if (
        model?.provider === 'openrouter' &&
        model.supportsThinking !== false &&
        requested !== 'none' &&
        !thinkingLevels.length
    )
        return requested
    if (!supported.length)
        throw new Error(
            'The selected model has no cached supported thinking modes. Refresh the account models or choose a model with known thinking capabilities.',
        )
    if (requested === 'none' || !thinkingLevels.length) return supported[0]
    // For graded thinking levels, use the nearest supported level. Prefer
    // the higher level on a tie.
    const order = GRADED_THINKING_LEVELS.indexOf(requested)
    const graded = thinkingLevels.filter((level) =>
        GRADED_THINKING_LEVELS.includes(level),
    )
    if (order < 0 || !graded.length) return thinkingLevels[0]
    return graded.reduce((nearest, level) => {
        const distance = Math.abs(GRADED_THINKING_LEVELS.indexOf(level) - order)
        const nearestDistance = Math.abs(
            GRADED_THINKING_LEVELS.indexOf(nearest) - order,
        )
        return distance <= nearestDistance ? level : nearest
    })
}

const GRADED_THINKING_LEVELS = [
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
    'ultra',
]

const PROVIDERS: Record<string, AiRuntimeProvider> = {
    openai: 'codex',
    anthropic: 'claude',
    'x-ai': 'grok',
    'meta-llama': 'muse',
    moonshotai: 'kimi',
    qwen: 'qwen',
}

function record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
}

function readReasoningSupport(model: Record<string, unknown>): {
    supportsNoThinking?: boolean
    supportedReasoningEfforts: string[]
} {
    const reasoning = record(model.reasoning)
    const parameters = model.supported_parameters
    return {
        supportsNoThinking:
            typeof reasoning.mandatory === 'boolean'
                ? !reasoning.mandatory
                : Array.isArray(parameters) &&
                    !parameters.includes('reasoning') &&
                    !parameters.includes('reasoning_effort')
                  ? true
                  : undefined,
        supportedReasoningEfforts: Array.isArray(reasoning.supported_efforts)
            ? reasoning.supported_efforts.filter(
                  (value): value is string => typeof value === 'string',
              )
            : [],
    }
}

export function parseModelPrices(
    data: Record<string, unknown>[],
): ModelPrice[] {
    const models = data.flatMap((model): ModelPrice[] => {
        if (typeof model.id !== 'string' || model.id.includes(':')) return []
        const [namespace, ...name] = model.id.split('/')
        const provider = PROVIDERS[namespace]
        const inputs = model.input_modalities
        const outputs = model.output_modalities
        if (
            !provider ||
            !name.length ||
            !Array.isArray(inputs) ||
            !inputs.includes('text') ||
            !Array.isArray(outputs) ||
            !outputs.includes('text')
        )
            return []
        const inputPerMillion =
            model.input_price_per_million == null
                ? NaN
                : Number(model.input_price_per_million)
        const outputPerMillion =
            model.output_price_per_million == null
                ? NaN
                : Number(model.output_price_per_million)
        const { supportsNoThinking, supportedReasoningEfforts } =
            readReasoningSupport(model)
        return [
            {
                id: model.id,
                provider,
                modelId: name.join('/'),
                inputPerMillion:
                    Number.isFinite(inputPerMillion) && inputPerMillion >= 0
                        ? inputPerMillion
                        : undefined,
                outputPerMillion:
                    Number.isFinite(outputPerMillion) && outputPerMillion >= 0
                        ? outputPerMillion
                        : undefined,
                contextLength:
                    typeof model.context_window_tokens === 'number'
                        ? model.context_window_tokens
                        : 0,
                createdAt:
                    typeof model.release_date_unix_seconds === 'number'
                        ? model.release_date_unix_seconds
                        : 0,
                isAvailable:
                    model.is_available === true &&
                    !(
                        typeof model.expiration_date === 'string' &&
                        Date.parse(model.expiration_date) <= Date.now()
                    ),
                expirationDate:
                    typeof model.expiration_date === 'string'
                        ? model.expiration_date
                        : null,
                supportsNoThinking,
                supportedReasoningEfforts,
            },
        ]
    })
    if (!models.length)
        throw new Error(
            'The shared model pricing catalog is empty. Run the central catalog refresh.',
        )
    return models
}

export function describeOpenRouterChatModels(
    data: Record<string, unknown>[],
): AiRuntimeModel[] {
    return data.flatMap((model): AiRuntimeModel[] => {
        if (typeof model.id !== 'string') return []
        const { supportsNoThinking, supportedReasoningEfforts } =
            readReasoningSupport(model)
        return [
            {
                id: model.id,
                name: typeof model.name === 'string' ? model.name : model.id,
                provider: 'openrouter',
                isDefault: model.id === AGENT_CHAT_DEFAULT_MODEL_ID,
                contextWindowTokens:
                    typeof model.context_window_tokens === 'number'
                        ? model.context_window_tokens
                        : undefined,
                supportsThinking: model.supports_thinking === true,
                metadata: {
                    supportedReasoningEfforts,
                    ...(supportsNoThinking === undefined
                        ? {}
                        : { supportsNoThinking }),
                },
            },
        ]
    })
}
