import type {
    ViewAiFilterDefinition,
    ViewExpression,
} from '@app/common/features/views/types'
import type {
    RuleCondition,
    RuleExpression,
} from '@/features/core/ui/components/rules-designer/expression'
import type { ViewsCreateDraft } from '../types'

function dateTimeLocalToTimestamp(
    value: string | undefined,
): number | undefined {
    if (!value?.trim()) return undefined
    const timestamp = new Date(value).getTime()
    return Number.isFinite(timestamp) ? timestamp : undefined
}

/** The rule part of a view's scope, without its library source. */
export function viewExpressionToRules(
    expression: ViewExpression,
    aiFilters: ViewAiFilterDefinition[] = [],
): RuleExpression | null {
    const promptById = new Map(
        aiFilters.map((definition) => [definition.id, definition.prompt]),
    )
    const visit = (node: ViewExpression): RuleExpression | null => {
        if (node.type === 'library') return null
        if (node.type === 'not') {
            const child = visit(node.child)
            return child ? { type: 'not', child } : null
        }
        if (node.type === 'group') {
            const children = node.children
                .map(visit)
                .filter((child): child is RuleExpression => child != null)
            if (children.length <= 1) return children[0] ?? null
            return { type: 'group', operator: node.operator, children }
        }
        if (node.type === 'query') return { type: 'keyword', text: node.text }
        if (node.type === 'tag') return { type: 'tag', tagId: node.tagId }
        if (node.type === 'contentType') {
            return { type: 'contentType', contentType: node.contentType }
        }
        if (node.type === 'time') {
            return {
                type: 'created',
                ...(node.start != null ? { start: node.start } : {}),
                ...(node.end != null ? { end: node.end } : {}),
            }
        }
        return {
            type: 'ai',
            prompt: promptById.get(node.aiFilterId) ?? '',
            ref: node.aiFilterId,
        }
    }
    return visit(expression)
}

function conditionToViewExpression(
    condition: RuleCondition,
    aiFilterIds: Map<RuleCondition, string>,
): ViewExpression {
    if (condition.type === 'keyword') {
        return { type: 'query', text: condition.text.trim() }
    }
    if (condition.type === 'tag') return { type: 'tag', tagId: condition.tagId }
    if (condition.type === 'contentType') {
        return { type: 'contentType', contentType: condition.contentType }
    }
    if (condition.type === 'created') {
        return {
            type: 'time',
            field: 'contentCreatedAt',
            start: condition.start,
            end: condition.end,
        }
    }
    return { type: 'aiFilter', aiFilterId: aiFilterIds.get(condition) ?? '' }
}

/**
 * The view expression and AI filter definitions of a rule tree. AI
 * conditions keep their filter id; a new one gets the next free id.
 */
export function rulesToViewExpression(rules: RuleExpression | null): {
    expression: ViewExpression | null
    aiFilters: ViewAiFilterDefinition[]
} {
    const aiFilterIds = new Map<RuleCondition, string>()
    const aiFilters: ViewAiFilterDefinition[] = []
    const usedIds = new Set<string>()
    const aiConditions: Extract<RuleCondition, { type: 'ai' }>[] = []
    const collect = (node: RuleExpression) => {
        if (node.type === 'group') node.children.forEach(collect)
        else if (node.type === 'not') collect(node.child)
        else if (node.type === 'ai') aiConditions.push(node)
    }
    if (rules) collect(rules)
    for (const condition of aiConditions) {
        if (condition.ref && !usedIds.has(condition.ref)) {
            usedIds.add(condition.ref)
            aiFilterIds.set(condition, condition.ref)
        }
    }
    let nextIndex = 1
    for (const condition of aiConditions) {
        let id = aiFilterIds.get(condition)
        if (!id) {
            while (usedIds.has(`ai-prompt-${nextIndex}`)) nextIndex += 1
            id = `ai-prompt-${nextIndex}`
            usedIds.add(id)
            aiFilterIds.set(condition, id)
        }
        aiFilters.push({
            id,
            prompt: condition.prompt.trim(),
            applyTo: 'fullContent',
        })
    }

    const visit = (node: RuleExpression): ViewExpression => {
        if (node.type === 'group' && node.children.length === 1) {
            return visit(node.children[0])
        }
        if (node.type === 'group') {
            return {
                type: 'group',
                operator: node.operator,
                children: node.children.map(visit),
            }
        }
        if (node.type === 'not')
            return { type: 'not', child: visit(node.child) }
        return conditionToViewExpression(node, aiFilterIds)
    }
    return { expression: rules ? visit(rules) : null, aiFilters }
}

/** The rules of a new view from a draft such as the current search filters. */
export function rulesFromCreateDraft(
    draft?: ViewsCreateDraft,
): RuleExpression | null {
    if (draft?.rulesExpression !== undefined) return draft.rulesExpression
    const children: RuleExpression[] = []
    const query = draft?.queryDraft?.trim()
    if (query) children.push({ type: 'keyword', text: query })

    const tagIds = [
        ...new Set(
            draft?.selectedTagIds ??
                draft?.tagGroups?.flatMap((group) => group.tagIds) ??
                [],
        ),
    ]
    const tagConditions: RuleExpression[] = tagIds.map((tagId) => ({
        type: 'tag',
        tagId,
    }))
    const tagOperator = draft?.tagOperator ?? 'OR'
    const tags: RuleExpression | null =
        tagConditions.length === 0
            ? null
            : tagConditions.length === 1
              ? tagConditions[0]
              : {
                    type: 'group',
                    operator: tagOperator === 'AND' ? 'AND' : 'OR',
                    children: tagConditions,
                }
    if (tags) {
        children.push(
            tagOperator === 'NOT' ? { type: 'not', child: tags } : tags,
        )
    }

    const contentTypes: RuleExpression[] = (
        draft?.selectedContentTypes ?? []
    ).map((contentType) => ({ type: 'contentType', contentType }))
    if (contentTypes.length === 1) children.push(contentTypes[0])
    if (contentTypes.length > 1) {
        children.push({ type: 'group', operator: 'OR', children: contentTypes })
    }

    const start = dateTimeLocalToTimestamp(draft?.timeStartDraft)
    const end = dateTimeLocalToTimestamp(draft?.timeEndDraft)
    if (start != null || end != null) {
        children.push({
            type: 'created',
            ...(start != null ? { start } : {}),
            ...(end != null ? { end } : {}),
        })
    }

    if (children.length <= 1) return children[0] ?? null
    return { type: 'group', operator: 'AND', children }
}
