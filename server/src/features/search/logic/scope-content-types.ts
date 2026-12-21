import type { ViewExpression } from '@app/common/features/views/types'

function getIncludedContentTypes(
    expression: ViewExpression,
): string[] | undefined {
    if (expression.type === 'contentType') {
        return [expression.contentType]
    }
    if (
        expression.type === 'group' &&
        expression.operator === 'OR' &&
        expression.children.length > 0
    ) {
        const contentTypes: string[] = []
        for (const child of expression.children) {
            if (child.type !== 'contentType') {
                return undefined
            }
            contentTypes.push(child.contentType)
        }
        return contentTypes
    }
    return undefined
}

/**
 * Moves "is one of these content types" conditions from the scope expression
 * into the content type filter. Both select the same content. The database
 * applies the filter while it reads the library, but evaluates an expression
 * that includes content types against the whole library first.
 */
export function moveIncludedContentTypesToFilter(params: {
    contentTypes: string[]
    scopeExpression?: ViewExpression
}): { contentTypes: string[]; scopeExpression?: ViewExpression } {
    const expression = params.scopeExpression
    if (!expression) {
        return params
    }
    const conditions =
        expression.type === 'group' && expression.operator === 'AND'
            ? expression.children
            : [expression]
    let included =
        params.contentTypes.length > 0 ? [...params.contentTypes] : undefined
    const remaining: ViewExpression[] = []
    for (const condition of conditions) {
        const contentTypes = getIncludedContentTypes(condition)
        if (!contentTypes) {
            remaining.push(condition)
            continue
        }
        included = included
            ? included.filter((contentType) =>
                  contentTypes.includes(contentType),
              )
            : [...new Set(contentTypes)]
    }
    // No type passes every condition, so nothing matches. The filter cannot
    // express that; the unchanged expression does.
    if (
        remaining.length === conditions.length ||
        !included ||
        included.length === 0
    ) {
        return params
    }

    return {
        contentTypes: included,
        scopeExpression:
            remaining.length === 0
                ? undefined
                : remaining.length === 1
                  ? remaining[0]
                  : { type: 'group', operator: 'AND', children: remaining },
    }
}
