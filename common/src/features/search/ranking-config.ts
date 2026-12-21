import type { ContentType } from '@app/common/features/page-interactions/types'
import type { SearchMediaIntentFilters } from './types'
import type { SearchQueryTextMatchMode } from './utils'

export type HybridSearchSelectorTypeWeights = Record<string, number>

export interface HybridSearchRankingConfig {
    channelWeights: {
        fts: number
        vector: number
        namedEntity: number
    }
    rrf: {
        k: number
        rankWindow: {
            fts: number
            vector: number
            namedEntity: number
        }
    }
    selectorTypeWeights: {
        fts: HybridSearchSelectorTypeWeights
        vector: HybridSearchSelectorTypeWeights
    }
    fts: {
        parentChunkCap: number
        aggregation: 'sum' | 'max' | 'discounted_remainder'
        remainderDiscount: number
        documentLengthNormalization: {
            mode: 'none' | 'bounded_log'
            strength: number
            minFactor: number
        }
    }
}

export interface HybridSearchRankingConfigOverride {
    channelWeights?: Partial<HybridSearchRankingConfig['channelWeights']>
    rrf?: {
        k?: number
        rankWindow?: Partial<HybridSearchRankingConfig['rrf']['rankWindow']>
    }
    selectorTypeWeights?: {
        fts?: HybridSearchSelectorTypeWeights
        vector?: HybridSearchSelectorTypeWeights
    }
    fts?: Partial<HybridSearchRankingConfig['fts']>
}

export interface ResolveHybridSearchRankingConfigInput {
    queryText?: string
    queryTextMatchMode?: SearchQueryTextMatchMode
    strictIntentApplied?: boolean
    hasQueryEmbedding: boolean
    contentTypes?: ContentType[]
    mediaIntent?: SearchMediaIntentFilters
}

type HybridSearchRankingProfileName =
    keyof typeof HYBRID_SEARCH_RANKING_PROFILES

interface HybridSearchRankingRule {
    id: string
    profile: HybridSearchRankingProfileName
    when(input: ResolveHybridSearchRankingConfigInput): boolean
    override?: HybridSearchRankingConfigOverride
}

const DEFAULT_RRF_K = 60
const DEFAULT_RRF_RANK_WINDOW = 100

const CURRENT_SELECTOR_TYPE_WEIGHTS: HybridSearchSelectorTypeWeights = {
    default: 1.0,
    title: 3.0,
    text_selector: 1.0,
    media_range: 1,
    'page-segment': 0.8,
    summary: 0.8,
    text_chunk: 0.8,
    image_description: 0.8,
    transcript_chunk: 0.8,
    video_screenshot: 0.8,
    image: 1.0,
}

/**
 * These defaults define the active weighted RRF scoring behavior.
 *
 * To ship new experiments without another SQL migration:
 * - add a new profile here
 * - add or adjust a rule in `HYBRID_SEARCH_RANKING_RULES`
 */
export const HYBRID_SEARCH_RANKING_PROFILES = {
    default: {
        channelWeights: {
            fts: 0.6,
            vector: 0.4,
            namedEntity: 0.2,
        },
        rrf: {
            k: DEFAULT_RRF_K,
            rankWindow: {
                fts: DEFAULT_RRF_RANK_WINDOW,
                vector: DEFAULT_RRF_RANK_WINDOW,
                namedEntity: DEFAULT_RRF_RANK_WINDOW,
            },
        },
        selectorTypeWeights: {
            fts: CURRENT_SELECTOR_TYPE_WEIGHTS,
            vector: CURRENT_SELECTOR_TYPE_WEIGHTS,
        },
        fts: {
            parentChunkCap: 3,
            aggregation: 'discounted_remainder',
            remainderDiscount: 0.35,
            documentLengthNormalization: {
                mode: 'bounded_log',
                strength: 0.1,
                minFactor: 0.6,
            },
        },
    },
    strictIntent: {
        channelWeights: {
            fts: 0.8,
            vector: 0.2,
            namedEntity: 0.2,
        },
        rrf: {
            k: DEFAULT_RRF_K,
            rankWindow: {
                fts: DEFAULT_RRF_RANK_WINDOW,
                vector: DEFAULT_RRF_RANK_WINDOW,
                namedEntity: DEFAULT_RRF_RANK_WINDOW,
            },
        },
        selectorTypeWeights: {
            fts: CURRENT_SELECTOR_TYPE_WEIGHTS,
            vector: CURRENT_SELECTOR_TYPE_WEIGHTS,
        },
        fts: {
            parentChunkCap: 3,
            aggregation: 'discounted_remainder',
            remainderDiscount: 0.35,
            documentLengthNormalization: {
                mode: 'bounded_log',
                strength: 0.1,
                minFactor: 0.6,
            },
        },
    },
} as const satisfies Record<string, HybridSearchRankingConfig>

export const HYBRID_SEARCH_RANKING_RULES: HybridSearchRankingRule[] = [
    {
        id: 'strict-intent',
        profile: 'strictIntent',
        when: (input) =>
            input.hasQueryEmbedding &&
            !!input.queryText?.trim() &&
            input.strictIntentApplied === true,
    },
    {
        id: 'default',
        profile: 'default',
        when: () => true,
    },
]

function cloneRankingConfig(
    config: HybridSearchRankingConfig,
): HybridSearchRankingConfig {
    return {
        channelWeights: {
            ...config.channelWeights,
        },
        rrf: {
            k: config.rrf.k,
            rankWindow: {
                ...config.rrf.rankWindow,
            },
        },
        selectorTypeWeights: {
            fts: {
                ...config.selectorTypeWeights.fts,
            },
            vector: {
                ...config.selectorTypeWeights.vector,
            },
        },
        fts: {
            ...config.fts,
            documentLengthNormalization: {
                ...config.fts.documentLengthNormalization,
            },
        },
    }
}

function mergeRankingConfig(
    base: HybridSearchRankingConfig,
    override?: HybridSearchRankingConfigOverride,
): HybridSearchRankingConfig {
    if (!override) {
        return base
    }

    return {
        channelWeights: {
            ...base.channelWeights,
            ...override.channelWeights,
        },
        rrf: {
            k: override.rrf?.k ?? base.rrf.k,
            rankWindow: {
                ...base.rrf.rankWindow,
                ...override.rrf?.rankWindow,
            },
        },
        selectorTypeWeights: {
            fts: {
                ...base.selectorTypeWeights.fts,
                ...override.selectorTypeWeights?.fts,
            },
            vector: {
                ...base.selectorTypeWeights.vector,
                ...override.selectorTypeWeights?.vector,
            },
        },
        fts: {
            ...base.fts,
            ...override.fts,
            documentLengthNormalization: {
                ...base.fts.documentLengthNormalization,
                ...override.fts?.documentLengthNormalization,
            },
        },
    }
}

export function resolveHybridSearchRankingConfig(
    input: ResolveHybridSearchRankingConfigInput,
): HybridSearchRankingConfig {
    for (const rule of HYBRID_SEARCH_RANKING_RULES) {
        if (!rule.when(input)) {
            continue
        }

        return mergeRankingConfig(
            cloneRankingConfig(HYBRID_SEARCH_RANKING_PROFILES[rule.profile]),
            rule.override,
        )
    }

    return cloneRankingConfig(HYBRID_SEARCH_RANKING_PROFILES.default)
}
