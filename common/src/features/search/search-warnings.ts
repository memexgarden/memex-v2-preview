export type SearchRewriteStatus =
    | 'not_requested'
    | 'llm_succeeded'
    | 'legacy_translate_succeeded'
    | 'deterministic_only'
    | 'llm_unavailable_fallback'
    | 'llm_failed_fallback'

export type SearchRewriteWarning =
    | 'search_rewrite_unavailable'
    | 'search_rewrite_failed'

export type SearchQualityWarning =
    | 'search_quality_degraded'
    /** AI search ran on an instance with neither an OpenRouter key nor Memex credits. */
    | 'openrouter_key_missing'
    /** The instance pays with Memex credits, and none are left. */
    | 'memex_credits_exhausted'

export type EmbeddingFailureReason =
    | 'missing_openrouter_config'
    | 'memex_credits_exhausted'
    | 'generation_failed'

export type SearchPaginationWarning = 'search_pagination_unavailable'
