import type { HybridSearchRankingConfig } from '@app/common/features/search/ranking-config'

export interface SearchRankingExperimentEnvironment {
    ftsParentAggregation?: string
    ftsRemainderDiscount?: string
    ftsLengthNormalization?: string
    ftsLengthNormalizationStrength?: string
    ftsLengthNormalizationMinFactor?: string
}

const clamp = (value: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, value))

const parseOptionalNumber = (value: string | undefined): number | null => {
    if (!value?.trim()) {
        return null
    }
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
}

export function applySearchRankingExperimentConfig(params: {
    config: HybridSearchRankingConfig
    environment: SearchRankingExperimentEnvironment
}): HybridSearchRankingConfig {
    const aggregation = params.environment.ftsParentAggregation
    const hasAggregationOverride =
        aggregation === 'sum' ||
        aggregation === 'max' ||
        aggregation === 'discounted_remainder'
    const configuredDiscount = parseOptionalNumber(
        params.environment.ftsRemainderDiscount,
    )
    const lengthNormalizationMode = params.environment.ftsLengthNormalization
    const hasLengthNormalizationOverride =
        lengthNormalizationMode === 'none' ||
        lengthNormalizationMode === 'bounded_log'
    const configuredLengthStrength = parseOptionalNumber(
        params.environment.ftsLengthNormalizationStrength,
    )
    const configuredLengthMinFactor = parseOptionalNumber(
        params.environment.ftsLengthNormalizationMinFactor,
    )

    if (!hasAggregationOverride && !hasLengthNormalizationOverride) {
        return params.config
    }

    return {
        ...params.config,
        fts: {
            ...params.config.fts,
            ...(hasAggregationOverride ? { aggregation } : {}),
            ...(hasAggregationOverride && configuredDiscount != null
                ? {
                      remainderDiscount: clamp(configuredDiscount, 0, 1),
                  }
                : {}),
            ...(hasLengthNormalizationOverride
                ? {
                      documentLengthNormalization: {
                          ...params.config.fts.documentLengthNormalization,
                          mode: lengthNormalizationMode,
                          ...(configuredLengthStrength != null
                              ? {
                                    strength: clamp(
                                        configuredLengthStrength,
                                        0,
                                        1,
                                    ),
                                }
                              : {}),
                          ...(configuredLengthMinFactor != null
                              ? {
                                    minFactor: clamp(
                                        configuredLengthMinFactor,
                                        0,
                                        1,
                                    ),
                                }
                              : {}),
                      },
                  }
                : {}),
        },
    }
}
