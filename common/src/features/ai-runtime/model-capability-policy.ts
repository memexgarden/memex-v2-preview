import type { AiRuntimeModel, AiRuntimeProvider } from './providers'
import { AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID } from './providers'
import {
    AI_IQ_MODELS_URL,
    isJsonObject,
    type AiIqCatalog,
    type AiIqModel,
} from './model-capabilities'

const PROVIDERS: Record<AiRuntimeProvider, string> = {
    codex: 'OpenAI',
    claude: 'Anthropic',
    grok: 'xAI',
    muse: 'Meta',
    kimi: 'Kimi',
    qwen: 'Alibaba',
    openrouter: 'OpenRouter',
}

function normalizeId(id: string): string {
    return id
        .toLowerCase()
        .split('/')
        .pop()!
        .replace(/^claude-/, '')
        .replace(/-\d{8}$|[-_]\d{4}-\d{2}-\d{2}$/, '')
        .replace(/[^a-z0-9]/g, '')
}

function matchModel(
    model: AiRuntimeModel,
    catalog: AiIqCatalog,
):
    | {
          model: AiIqModel
          match: string
      }
    | undefined {
    const candidates = catalog.models.filter(
        (candidate) => candidate.provider === PROVIDERS[model.provider],
    )
    const canonicalId =
        typeof model.metadata?.canonicalModelId === 'string'
            ? model.metadata.canonicalModelId
            : model.id
    const exact = candidates.filter(
        (candidate) => normalizeId(candidate.id) === normalizeId(canonicalId),
    )
    if (exact.length === 1) return { model: exact[0], match: 'model_id' }
    // Native Claude aliases such as "haiku" follow the latest release in that family.
    if (model.provider === 'claude' && /^[a-z]+$/.test(canonicalId)) {
        const aliases = candidates
            .filter((candidate) => candidate.id.startsWith(`${canonicalId}-`))
            .sort(
                (left, right) =>
                    (right.releaseDate ?? '').localeCompare(
                        left.releaseDate ?? '',
                    ) || left.id.localeCompare(right.id),
            )
        if (aliases.length)
            return { model: aliases[0], match: 'latest_family_alias' }
    }
    return undefined
}

export function enrichModelCapabilities(
    models: AiRuntimeModel[],
    catalog: AiIqCatalog,
): AiRuntimeModel[] {
    return models.map((model) => {
        const metadata = { ...model.metadata }
        delete metadata.aiIq
        const match = matchModel(model, catalog)
        if (!match || model.usesProviderAccountDefault)
            return { ...model, metadata }
        const capability = match.model
        return {
            ...model,
            metadata: {
                ...metadata,
                aiIq: {
                    source: AI_IQ_MODELS_URL,
                    catalogUpdatedAt: catalog.updatedAt,
                    methodologyVersion: catalog.methodologyVersion,
                    modelId: capability.id,
                    match: match.match,
                    providerTier: capability.providerTier,
                    isFlagship: capability.providerTier === 0,
                    modelType: capability.modelType,
                    generationOffset: capability.generationOffset,
                    releaseDate: capability.releaseDate,
                    iq: capability.iq,
                    rank: capability.rank,
                    dimensions: capability.dimensions,
                    iqCoverage: capability.iqCoverage,
                    updatedAt: capability.updatedAt,
                },
            },
        }
    })
}

export function modelCapability(model: AiRuntimeModel | undefined) {
    const capability = model?.metadata?.aiIq
    return isJsonObject(capability) &&
        capability.source === AI_IQ_MODELS_URL &&
        typeof capability.providerTier === 'number' &&
        Number.isFinite(capability.providerTier)
        ? capability
        : undefined
}

function isBackgroundEligible(model: AiRuntimeModel): boolean {
    return (
        model.id !== AI_RUNTIME_PROVIDER_DEFAULT_MODEL_ID &&
        !model.usesProviderAccountDefault &&
        !!modelCapability(model) &&
        (model.provider === 'grok' ||
            Number(modelCapability(model)!.providerTier) < 0)
    )
}

export function defaultBackgroundModel(
    models: AiRuntimeModel[],
): AiRuntimeModel | undefined {
    return models.filter(isBackgroundEligible).sort((left, right) => {
        const a = modelCapability(left)!
        const b = modelCapability(right)!
        // AI IQ uses zero for flagship and increasingly negative numbers for smaller tiers.
        const tierOrder =
            left.provider === 'grok'
                ? 0
                : Number(a.providerTier) - Number(b.providerTier)
        return (
            tierOrder ||
            String(b.releaseDate ?? '').localeCompare(
                String(a.releaseDate ?? ''),
            ) ||
            Number(b.generationOffset ?? -Infinity) -
                Number(a.generationOffset ?? -Infinity) ||
            left.id.localeCompare(right.id)
        )
    })[0]
}

/**
 * The background model on another provider that matches a model's AI IQ
 * provider tier: the nearest tier, the cheaper one on a tie, then the newest
 * release. Without a known tier it is the automatic background default.
 */
export function equivalentBackgroundModel(
    models: AiRuntimeModel[],
    providerTier: number | undefined,
): AiRuntimeModel | undefined {
    if (providerTier === undefined) return defaultBackgroundModel(models)
    const distance = (model: AiRuntimeModel) =>
        Math.abs(Number(modelCapability(model)!.providerTier) - providerTier)
    return models.filter(isBackgroundEligible).sort((left, right) => {
        const a = modelCapability(left)!
        const b = modelCapability(right)!
        return (
            distance(left) - distance(right) ||
            Number(a.providerTier) - Number(b.providerTier) ||
            String(b.releaseDate ?? '').localeCompare(
                String(a.releaseDate ?? ''),
            ) ||
            left.id.localeCompare(right.id)
        )
    })[0]
}
