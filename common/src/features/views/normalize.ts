import { parsePersistedContentEntityTypes } from '@app/common/features/content-entity-types/types'
import {
    collectViewExpressionAiFilterIds,
    normalizeViewAiFilterDefinitions,
    type ViewAiFilterDefinition,
    type ViewExpression,
    type ViewExpressionFamily,
    type ViewScopeV1,
} from './types'

export { normalizeViewAiFilterDefinitions } from './types'

function normalizeViewDefaults(
    defaults: ViewScopeV1['defaults'],
): ViewScopeV1['defaults'] | undefined {
    if (!defaults) {
        return undefined
    }

    const normalized: NonNullable<ViewScopeV1['defaults']> = {}
    if (defaults.sortBy === 'date-asc' || defaults.sortBy === 'date-desc') {
        normalized.sortBy = defaults.sortBy
    }
    if (typeof defaults.includeNotes === 'boolean') {
        normalized.includeNotes = defaults.includeNotes
    }

    return Object.keys(normalized).length > 0 ? normalized : undefined
}

function normalizeLeafExpression(
    expression: ViewExpression,
): { expression: ViewExpression; family: ViewExpressionFamily } | null {
    if (expression.type === 'query') {
        const text = expression.text.trim()
        if (!text) {
            throw new Error('View query expression requires text')
        }
        return { expression: { type: 'query', text }, family: 'query' }
    }

    if (expression.type === 'tag') {
        const tagId = expression.tagId.trim()
        if (!tagId) {
            throw new Error('View tag expression requires a tagId')
        }
        return { expression: { type: 'tag', tagId }, family: 'tag' }
    }

    if (expression.type === 'contentType') {
        const [contentType] = parsePersistedContentEntityTypes({
            values: [expression.contentType],
            fieldName: 'view content type expression',
        })
        if (!contentType) {
            throw new Error(
                'View content type expression requires a contentType',
            )
        }
        return {
            expression: { type: 'contentType', contentType },
            family: 'contentType',
        }
    }

    if (expression.type === 'time') {
        if (expression.field !== 'contentCreatedAt') {
            throw new Error('Unsupported view time range field')
        }
        const normalized =
            Number.isFinite(expression.start) || Number.isFinite(expression.end)
                ? {
                      type: 'time' as const,
                      field: 'contentCreatedAt' as const,
                      start: Number.isFinite(expression.start)
                          ? expression.start
                          : undefined,
                      end: Number.isFinite(expression.end)
                          ? expression.end
                          : undefined,
                  }
                : null
        if (!normalized) {
            throw new Error('View time expression requires a start or end')
        }
        return { expression: normalized, family: 'time' }
    }

    if (expression.type === 'library') {
        return { expression: { type: 'library' }, family: 'library' }
    }

    if (expression.type === 'aiFilter') {
        const aiFilterId = expression.aiFilterId.trim()
        if (!aiFilterId) {
            throw new Error('View AI filter expression requires an aiFilterId')
        }
        return {
            expression: { type: 'aiFilter', aiFilterId },
            family: 'aiFilter',
        }
    }

    return null
}

function normalizeViewExpression(expression: ViewExpression): {
    expression: ViewExpression
    family: ViewExpressionFamily | null
} {
    const leaf = normalizeLeafExpression(expression)
    if (leaf) {
        return leaf
    }

    if (expression.type === 'not') {
        const child = normalizeViewExpression(expression.child)
        return {
            expression: { type: 'not', child: child.expression },
            family: child.family,
        }
    }

    if (expression.type !== 'group') {
        throw new Error('Unsupported view expression type')
    }

    if (expression.operator !== 'AND' && expression.operator !== 'OR') {
        throw new Error('Unsupported view expression operator')
    }
    if (
        !Array.isArray(expression.children) ||
        expression.children.length === 0
    ) {
        throw new Error('View expression groups require children')
    }

    const children = expression.children.map((child) =>
        normalizeViewExpression(child),
    )
    const childFamilies = new Set(children.map((child) => child.family))

    return {
        expression: {
            type: 'group',
            operator: expression.operator,
            children: children.map((child) => child.expression),
        },
        family: childFamilies.size === 1 ? [...childFamilies][0] : null,
    }
}

export function normalizeViewScope(scope: ViewScopeV1): ViewScopeV1 {
    if (scope.version !== 1) {
        throw new Error('Unsupported view scope version')
    }

    const expression = normalizeViewExpression(scope.expression).expression
    const defaults = normalizeViewDefaults(scope.defaults)
    const aiFilterIds = collectViewExpressionAiFilterIds(expression)
    if (new Set(aiFilterIds).size !== aiFilterIds.length) {
        throw new Error('View AI filter expressions require unique aiFilterIds')
    }

    return {
        version: 1,
        expression,
        ...(defaults ? { defaults } : {}),
    }
}

export function normalizeViewAiFilters(
    aiFilters: readonly ViewAiFilterDefinition[],
    scope: ViewScopeV1,
): ViewAiFilterDefinition[] {
    const normalized = normalizeViewAiFilterDefinitions(aiFilters)
    const definitionIds = normalized.map((filter) => filter.id)
    const referencedIds = collectViewExpressionAiFilterIds(scope.expression)
    const referencedIdSet = new Set(referencedIds)
    const definitionIdSet = new Set(definitionIds)
    const missingDefinition = referencedIds.find(
        (filterId) => !definitionIdSet.has(filterId),
    )
    if (missingDefinition) {
        throw new Error(
            `View AI filter expression references missing definition: ${missingDefinition}`,
        )
    }

    const unusedDefinition = definitionIds.find(
        (filterId) => !referencedIdSet.has(filterId),
    )
    if (unusedDefinition) {
        throw new Error(
            `View AI filter definition is not referenced by the scope: ${unusedDefinition}`,
        )
    }

    return normalized
}

export function normalizeViewConfiguration(input: {
    scope: ViewScopeV1
    aiFilters?: readonly ViewAiFilterDefinition[]
}): {
    scope: ViewScopeV1
    aiFilters: ViewAiFilterDefinition[]
} {
    const scope = normalizeViewScope(input.scope)
    return {
        scope,
        aiFilters: normalizeViewAiFilters(input.aiFilters ?? [], scope),
    }
}
