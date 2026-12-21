import {
    isPersistedContentEntityType,
    type PersistedContentEntityType,
} from '@app/common/features/page-interactions/content-entity-types'
import type { ViewExpression } from '@app/common/features/views/types'

export type SearchSessionFilterInput = {
    query?: string
    viewIds?: string[]
    contentEntityIds?: string[]
    includeUserLibrary?: boolean
    tagName?: string
    tagId?: string
    tag?: string
    tag_ids?: string[]
    tagMatchStrategy?: 'AND' | 'OR'
    dateFrom?: string
    dateTo?: string
    timeRange?: { start?: number; end?: number }
    contentTypes?: readonly unknown[]
    siteDomains?: string[]
    namedEntityIds?: string[]
    scopeExpression?: ViewExpression
}

const isContentTypeChoice = (expression: ViewExpression): boolean =>
    expression.type === 'contentType' ||
    (expression.type === 'group' &&
        expression.operator === 'OR' &&
        expression.children.length > 0 &&
        expression.children.every((child) => child.type === 'contentType'))

const isTagChoice = (expression: ViewExpression): boolean =>
    expression.type === 'tag' ||
    (expression.type === 'group' &&
        expression.children.length > 0 &&
        expression.children.every((child) => child.type === 'tag'))

function getPureIncludedContentTypes(
    expression: ViewExpression,
): PersistedContentEntityType[] | undefined {
    if (expression.type === 'contentType') {
        return isPersistedContentEntityType(expression.contentType)
            ? [expression.contentType]
            : undefined
    }
    if (
        expression.type === 'group' &&
        expression.operator === 'OR' &&
        expression.children.length > 0
    ) {
        const contentTypes: PersistedContentEntityType[] = []
        for (const child of expression.children) {
            if (
                child.type !== 'contentType' ||
                !isPersistedContentEntityType(child.contentType)
            ) {
                return undefined
            }
            contentTypes.push(child.contentType)
        }
        return contentTypes
    }
    return undefined
}

function hasNonEmptyFilterArray(value: unknown): boolean {
    if (value == null) return false
    if (!Array.isArray(value)) return true
    return value.length > 0
}

/**
 * Splits a search scope into the part a ranked result list is built for and
 * the conditions that only narrow that list afterwards.
 *
 * Excluded content types stay in the base. They change the ranking itself: a
 * note and its page are grouped into one result only while both are in scope.
 * Included content types, tags and time ranges narrow the list. A scope with
 * any other condition has no base, and such a search keeps no list.
 */
export function resolveSearchSessionBaseScope(
    expression: ViewExpression | undefined,
): { supported: false } | { supported: true; baseExpression?: ViewExpression } {
    if (!expression) {
        return { supported: true }
    }
    const conditions =
        expression.type === 'group' && expression.operator === 'AND'
            ? expression.children
            : [expression]
    const base: ViewExpression[] = []
    for (const condition of conditions) {
        if (condition.type === 'not' && isContentTypeChoice(condition.child)) {
            base.push(condition)
        } else if (
            !isContentTypeChoice(condition) &&
            !isTagChoice(condition) &&
            !(condition.type === 'not' && isTagChoice(condition.child)) &&
            condition.type !== 'time'
        ) {
            return { supported: false }
        }
    }

    return {
        supported: true,
        baseExpression:
            base.length === 0
                ? undefined
                : base.length === 1
                  ? base[0]
                  : { type: 'group', operator: 'AND', children: base },
    }
}

/**
 * Returns the exact allowed persisted content-entity types when a session
 * request narrows `baseInput` exclusively by direct `content_entities.type`
 * inclusions (via `input.contentTypes` and/or pure included `contentType`
 * clauses in `input.scopeExpression`, while preserving `baseInput`'s base
 * scope and source parameters).
 *
 * Returns `undefined` whenever any relational, temporal, domain, entity,
 * tag-strategy, unknown/unsupported content-type, or non-content-type scope
 * filter is present so callers fall back to Postgres scope resolution.
 */
export function resolvePureContentTypeNarrowingTypes(params: {
    input: SearchSessionFilterInput
    baseInput: Pick<
        SearchSessionFilterInput,
        | 'query'
        | 'viewIds'
        | 'contentEntityIds'
        | 'includeUserLibrary'
        | 'scopeExpression'
    >
}): Set<PersistedContentEntityType> | undefined {
    const { input, baseInput } = params
    if (
        (input.query?.trim() ?? '') !== (baseInput.query?.trim() ?? '') ||
        JSON.stringify(input.viewIds ?? null) !==
            JSON.stringify(baseInput.viewIds ?? null) ||
        JSON.stringify(input.contentEntityIds ?? null) !==
            JSON.stringify(baseInput.contentEntityIds ?? null) ||
        (input.includeUserLibrary ?? null) !==
            (baseInput.includeUserLibrary ?? null)
    ) {
        return undefined
    }

    if (
        input.tagName != null ||
        input.tagId != null ||
        (input.tag != null && input.tag.length > 0) ||
        hasNonEmptyFilterArray(input.tag_ids) ||
        (input.tagMatchStrategy != null && input.tagMatchStrategy !== 'AND') ||
        hasNonEmptyFilterArray(input.siteDomains) ||
        hasNonEmptyFilterArray(input.namedEntityIds) ||
        input.dateFrom != null ||
        input.dateTo != null ||
        input.timeRange?.start != null ||
        input.timeRange?.end != null
    ) {
        return undefined
    }

    let allowedContentTypes: Set<PersistedContentEntityType> | undefined
    if (input.contentTypes != null) {
        if (!Array.isArray(input.contentTypes)) {
            return undefined
        }
        if (input.contentTypes.length > 0) {
            const parsedTypes = new Set<PersistedContentEntityType>()
            for (const value of input.contentTypes) {
                if (!isPersistedContentEntityType(value)) {
                    return undefined
                }
                parsedTypes.add(value)
            }
            allowedContentTypes = parsedTypes
        }
    }

    let remainingExpression: ViewExpression | undefined
    if (input.scopeExpression != null) {
        const conditions =
            input.scopeExpression.type === 'group' &&
            input.scopeExpression.operator === 'AND'
                ? input.scopeExpression.children
                : [input.scopeExpression]
        const remaining: ViewExpression[] = []
        for (const condition of conditions) {
            const includedTypes = getPureIncludedContentTypes(condition)
            if (!includedTypes) {
                remaining.push(condition)
                continue
            }
            const includedSet = new Set(includedTypes)
            allowedContentTypes = allowedContentTypes
                ? new Set(
                      [...allowedContentTypes].filter((contentType) =>
                          includedSet.has(contentType),
                      ),
                  )
                : includedSet
        }
        remainingExpression =
            remaining.length === 0
                ? undefined
                : remaining.length === 1
                  ? remaining[0]
                  : { type: 'group', operator: 'AND', children: remaining }
    }

    if (
        JSON.stringify(remainingExpression ?? null) !==
        JSON.stringify(baseInput.scopeExpression ?? null)
    ) {
        return undefined
    }

    if (allowedContentTypes == null) {
        return undefined
    }

    // Matches Postgres `ce_filter.type != 'selector'` in qdrant_search_content_scope_internal.
    allowedContentTypes.delete('selector')
    return allowedContentTypes
}

/**
 * Resolves eligible content IDs directly from a stored session's in-memory
 * `resultTypesByResultId` map for pure content-type narrowing.
 *
 * Returns `undefined` if any mapped result lacks a valid persisted type or
 * two result IDs for the same content ID disagree on their type, allowing the
 * caller to fall back to Postgres scope resolution.
 */
export function resolveEligibleContentIdsFromResultTypes(params: {
    contentIdByResultId: Record<string, string>
    resultTypesByResultId: Record<string, PersistedContentEntityType>
    allowedContentTypes: ReadonlySet<PersistedContentEntityType>
}): Set<string> | undefined {
    const eligibleContentIds = new Set<string>()
    const seenTypeByContentId = new Map<string, PersistedContentEntityType>()

    for (const [resultId, contentId] of Object.entries(
        params.contentIdByResultId,
    )) {
        const resultType = params.resultTypesByResultId[resultId]
        if (!isPersistedContentEntityType(resultType)) {
            return undefined
        }
        const previousType = seenTypeByContentId.get(contentId)
        if (previousType != null && previousType !== resultType) {
            return undefined
        }
        seenTypeByContentId.set(contentId, resultType)

        if (
            resultType !== 'selector' &&
            params.allowedContentTypes.has(resultType)
        ) {
            eligibleContentIds.add(contentId)
        }
    }

    return eligibleContentIds
}

/**
 * The stored ranking as one request sees it: only the results whose content
 * passes the request's filters, in their ranked order. The first page a
 * search already showed stays first, so its later pages neither repeat nor
 * skip a result.
 */
export function resolveSearchSessionView(params: {
    rankedResultIds: string[]
    contentIdByResultId: Record<string, string>
    eligibleContentIds?: Set<string>
    shownFirstPageResultIds?: string[]
}): string[] {
    const passes = (resultId: string): boolean => {
        const contentId = params.contentIdByResultId[resultId]
        return (
            contentId != null &&
            (params.eligibleContentIds == null ||
                params.eligibleContentIds.has(contentId))
        )
    }
    const shown = (params.shownFirstPageResultIds ?? []).filter(passes)
    const shownIds = new Set(shown)

    return [
        ...shown,
        ...params.rankedResultIds.filter(
            (resultId) => !shownIds.has(resultId) && passes(resultId),
        ),
    ]
}
