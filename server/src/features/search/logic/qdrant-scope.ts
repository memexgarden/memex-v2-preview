import type { QdrantFilter } from '../storage/qdrant-search-storage'

const UUID_REGEX =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type QdrantScopeMode = 'postgres_content_ids' | 'direct_user_ids'

export interface QdrantContentScope {
    mode: QdrantScopeMode
    contentIds: string[]
    namedEntityContentIds: string[]
    filter: QdrantFilter
}

const NOT_SCOPE_NODE_KEYS = new Set(['type', 'child'])
const GROUP_SCOPE_NODE_KEYS = new Set(['type', 'operator', 'children'])
const CONTENT_TYPE_SCOPE_NODE_KEYS = new Set(['type', 'contentType'])

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

function hasOnlyAllowedKeys(
    record: Record<string, unknown>,
    allowedKeys: ReadonlySet<string>,
): boolean {
    return Object.entries(record).every(
        ([key, entry]) => entry === undefined || allowedKeys.has(key),
    )
}

function asRecord(value: unknown): Record<string, unknown> {
    return isPlainObject(value) ? value : {}
}

function extractContentTypeLeaf(value: unknown): string | null {
    if (!isPlainObject(value)) return null
    if (!hasOnlyAllowedKeys(value, CONTENT_TYPE_SCOPE_NODE_KEYS)) return null
    if (value.type !== 'contentType') return null
    if (
        typeof value.contentType !== 'string' ||
        value.contentType.trim().length === 0
    ) {
        return null
    }
    return value.contentType
}

/**
 * Extracts excluded content types when `value` matches the exact pure
 * excluded-content-type `p_scope_expression` shape unpacked by PostgreSQL
 * (`v_scope_excluded_content_types` in `qdrant_hybrid_search_v1_internal` and
 * `qdrant_rerank_candidates_v1_internal`):
 * - `{ type: 'not', child: { type: 'contentType', contentType: nonEmptyString } }`
 * - `{ type: 'not', child: { type: 'group', operator?: 'OR' (case-insensitive, default 'OR'), children: non-empty contentType[] } }`
 *
 * Returns `null` for any other expression shape.
 */
export function extractExcludedContentTypesFromScopeExpression(
    value: unknown,
): string[] | null {
    if (!isPlainObject(value)) return null
    if (!hasOnlyAllowedKeys(value, NOT_SCOPE_NODE_KEYS)) return null
    if (value.type !== 'not') return null

    const child = value.child
    if (!isPlainObject(child)) return null

    const singleContentType = extractContentTypeLeaf(child)
    if (singleContentType !== null) {
        return [singleContentType]
    }

    if (
        child.type !== 'group' ||
        !hasOnlyAllowedKeys(child, GROUP_SCOPE_NODE_KEYS)
    ) {
        return null
    }

    const operator = child.operator
    if (
        operator !== undefined &&
        operator !== null &&
        (typeof operator !== 'string' || operator.toUpperCase() !== 'OR')
    ) {
        return null
    }

    if (!Array.isArray(child.children) || child.children.length === 0) {
        return null
    }

    const excludedContentTypes: string[] = []
    for (const entry of child.children) {
        const contentType = extractContentTypeLeaf(entry)
        if (contentType === null) return null
        excludedContentTypes.push(contentType)
    }

    return [...new Set(excludedContentTypes)]
}

export function isPureExcludedContentTypeScopeExpression(
    value: unknown,
): boolean {
    return extractExcludedContentTypesFromScopeExpression(value) !== null
}

function hasNonEmptyArray(value: unknown): boolean {
    if (value == null) return false
    if (!Array.isArray(value)) return true
    return value.length > 0
}

function hasNonEmptyValue(value: unknown): boolean {
    if (value == null) return false
    if (typeof value === 'string') return value.trim().length > 0
    return true
}

function hasActiveMediaIntent(value: unknown): boolean {
    if (value == null) return false
    if (typeof value !== 'object' || Array.isArray(value)) return true
    return Object.values(value as Record<string, unknown>).some(
        (entry) => entry != null && entry !== false && entry !== '',
    )
}

function hasNamedEntityRetrievalFilters(value: unknown): boolean {
    if (value == null) return false
    if (typeof value !== 'object' || Array.isArray(value)) return true
    const entities = (value as Record<string, unknown>).entities
    if (entities == null) return false
    if (!Array.isArray(entities)) return true
    return entities.length > 0
}

/**
 * Returns true ONLY when the direct-user-scope cutover toggle is explicitly
 * enabled AND the search request is a pure global user-library search with
 * zero relational, temporal, media, domain, entity, or general scope-expression
 * filters checked by `qdrant_search_content_scope_v1`. A pure excluded
 * content-type `p_scope_expression` (e.g. default dashboard exclusion of
 * `annotation` / `chatThread`) is allowed because Postgres applies
 * `v_scope_excluded_content_types` directly to the returned Qdrant candidate IDs.
 */
export function canUseDirectQdrantUserScope(
    payload: Record<string, unknown>,
    options: { enabled: boolean },
): boolean {
    if (!options.enabled) return false

    if (
        typeof payload.p_user_id !== 'string' ||
        !UUID_REGEX.test(payload.p_user_id)
    ) {
        return false
    }
    if (
        payload.p_include_user_library !== undefined &&
        payload.p_include_user_library !== null &&
        payload.p_include_user_library !== true
    ) {
        return false
    }

    if (hasNonEmptyArray(payload.p_tag_ids)) return false
    if (hasNonEmptyArray(payload.p_view_ids)) return false
    if (hasNonEmptyArray(payload.p_feed_ids)) return false
    if (hasNonEmptyArray(payload.p_feed_read_states)) return false
    if (hasNonEmptyArray(payload.p_content_entity_ids)) return false
    if (hasNonEmptyArray(payload.p_content_types)) return false
    if (hasNonEmptyArray(payload.p_people_search_terms)) return false
    if (hasNonEmptyArray(payload.p_public_library_memex_handles)) return false
    if (hasNonEmptyValue(payload.p_time_start)) return false
    if (hasNonEmptyValue(payload.p_time_end)) return false
    if (
        payload.p_scope_expression != null &&
        !isPureExcludedContentTypeScopeExpression(payload.p_scope_expression)
    ) {
        return false
    }

    if (
        payload.p_ranking_config != null &&
        (typeof payload.p_ranking_config !== 'object' ||
            Array.isArray(payload.p_ranking_config))
    ) {
        return false
    }
    const rankingConfig = asRecord(payload.p_ranking_config)
    if (rankingConfig.contentEntityIdsOnly === true) return false
    if (hasNonEmptyArray(rankingConfig.siteDomains)) return false
    if (hasActiveMediaIntent(rankingConfig.mediaIntent)) return false
    if (hasNamedEntityRetrievalFilters(rankingConfig.namedEntityRetrieval)) {
        return false
    }

    return true
}

/**
 * Whether a ranking may skip the library and leave membership to the
 * caller's visible-page check: the direct user scope without annotations,
 * whose privacy needs the content row, and without a date order, which needs
 * the save date. `qdrant_rerank_candidates_v1_internal` enforces the same.
 */
export function canRankWithPageMembershipCheck(
    payload: Record<string, unknown>,
): boolean {
    return (
        canUseDirectQdrantUserScope(payload, { enabled: true }) &&
        typeof payload.p_query_text === 'string' &&
        payload.p_query_text.trim() !== '' &&
        payload.p_query_embedding == null &&
        payload.p_sort_by == null &&
        extractExcludedContentTypesFromScopeExpression(
            payload.p_scope_expression,
        )?.includes('annotation') === true
    )
}

/** Filters Qdrant directly by the indexed `user_ids` UUID payload array. */
export function compileDirectQdrantUserScope(
    userId: string,
): QdrantContentScope {
    if (!UUID_REGEX.test(userId)) {
        throw new Error('Invalid user ID for direct Qdrant search scope')
    }
    return {
        mode: 'direct_user_ids',
        contentIds: [],
        namedEntityContentIds: [],
        filter: {
            must: [{ key: 'user_ids', match: { value: userId } }],
        },
    }
}

function contentIds(value: unknown): string[] {
    if (
        !Array.isArray(value) ||
        value.some((id) => typeof id !== 'string' || !UUID_REGEX.test(id))
    ) {
        throw new Error('Invalid PostgreSQL search scope content IDs')
    }
    return [...new Set(value as string[])]
}

/** The complete search universe comes from PostgreSQL, including all relational filters. */
export function compileQdrantSearchScope(value: unknown): QdrantContentScope {
    if (value == null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Invalid PostgreSQL search scope')
    }
    const response = value as Record<string, unknown>
    const ids = contentIds(response.content_ids)
    const namedIds = contentIds(response.named_entity_content_ids)
    const allowed = new Set(ids)
    if (namedIds.some((id) => !allowed.has(id))) {
        throw new Error(
            'Named entity search scope exceeds the authorized content scope',
        )
    }
    return {
        mode: 'postgres_content_ids',
        contentIds: ids,
        namedEntityContentIds: namedIds,
        filter: ids.length
            ? { must: [{ key: 'content_id', match: { any: ids } }] }
            : { must: [{ has_id: [] }] },
    }
}
