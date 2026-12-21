import type { PersistedContentEntityType } from '../page-interactions/types'
import { isPersistedContentEntityType } from '../page-interactions/content-entity-types'

export type AutoTaggingConditionOperator = 'AND' | 'OR'

export type AutoTaggingContentTypeCondition = {
    type: 'contentType'
    contentType: PersistedContentEntityType
}

export type AutoTaggingTagCondition = {
    type: 'tag'
    tagId: string
}

export type AutoTaggingKeywordCondition = {
    type: 'keyword'
    text: string
}

export type AutoTaggingAiPromptApplyTo = 'summary' | 'fullContent'

export type RelevanceScore = 1 | 2 | 3 | 4 | 5

export type RelevanceRubricLevel = {
    score: RelevanceScore
    label: string
    description: string
}

export type RelevanceRubric = {
    version: 1
    notRelevantDescription: string
    levels: [
        RelevanceRubricLevel,
        RelevanceRubricLevel,
        RelevanceRubricLevel,
        RelevanceRubricLevel,
        RelevanceRubricLevel,
    ]
}

const MAX_RUBRIC_LABEL_LENGTH = 80
const MAX_RUBRIC_DESCRIPTION_LENGTH = 300

function normalizeRubricText(params: {
    value: unknown
    fieldName: string
    maxLength: number
}): string {
    if (typeof params.value !== 'string') {
        throw new Error(`${params.fieldName} must be a string`)
    }
    const normalized = params.value.trim()
    if (!normalized) {
        throw new Error(`${params.fieldName} cannot be empty`)
    }
    if (Array.from(normalized).length > params.maxLength) {
        throw new Error(
            `${params.fieldName} must be at most ${params.maxLength} characters`,
        )
    }
    return normalized
}

export function normalizeRelevanceRubric(value: unknown): RelevanceRubric {
    if (!value || typeof value !== 'object') {
        throw new Error('Relevance rubric must be an object')
    }
    const candidate = value as {
        version?: unknown
        notRelevantDescription?: unknown
        levels?: unknown
    }
    if (candidate.version !== 1) {
        throw new Error('Unsupported relevance rubric version')
    }
    if (!Array.isArray(candidate.levels) || candidate.levels.length !== 5) {
        throw new Error('Relevance rubric must define exactly five levels')
    }

    const levels = candidate.levels.map((level, index) => {
        if (!level || typeof level !== 'object') {
            throw new Error(`Relevance rubric level ${index + 1} is invalid`)
        }
        const levelCandidate = level as {
            score?: unknown
            label?: unknown
            description?: unknown
        }
        const expectedScore = (index + 1) as RelevanceScore
        if (levelCandidate.score !== expectedScore) {
            throw new Error(
                `Relevance rubric level ${index + 1} must use score ${expectedScore}`,
            )
        }
        return {
            score: expectedScore,
            label: normalizeRubricText({
                value: levelCandidate.label,
                fieldName: `Relevance rubric level ${expectedScore} label`,
                maxLength: MAX_RUBRIC_LABEL_LENGTH,
            }),
            description: normalizeRubricText({
                value: levelCandidate.description,
                fieldName: `Relevance rubric level ${expectedScore} description`,
                maxLength: MAX_RUBRIC_DESCRIPTION_LENGTH,
            }),
        }
    }) as RelevanceRubric['levels']

    return {
        version: 1,
        notRelevantDescription: normalizeRubricText({
            value: candidate.notRelevantDescription,
            fieldName: 'Relevance rubric not-relevant description',
            maxLength: MAX_RUBRIC_DESCRIPTION_LENGTH,
        }),
        levels,
    }
}

export type AutoTaggingAiPromptCondition = {
    type: 'aiPrompt'
    prompt: string
    applyTo?: AutoTaggingAiPromptApplyTo
}

export type AutoTaggingLeafCondition =
    | AutoTaggingContentTypeCondition
    | AutoTaggingTagCondition
    | AutoTaggingKeywordCondition
    | AutoTaggingAiPromptCondition

export type AutoTaggingGroupCondition = {
    type: 'group'
    operator: AutoTaggingConditionOperator
    children: AutoTaggingConditionExpression[]
}

export type AutoTaggingNotCondition = {
    type: 'not'
    child: AutoTaggingConditionExpression
}

export type AutoTaggingConditionExpression =
    | AutoTaggingLeafCondition
    | AutoTaggingGroupCondition
    | AutoTaggingNotCondition

export function isAutoTaggingConditionExpression(
    value: unknown,
): value is AutoTaggingConditionExpression {
    if (!value || typeof value !== 'object') {
        return false
    }

    const candidate = value as { type?: unknown }
    if (candidate.type === 'contentType') {
        return isPersistedContentEntityType(
            (value as { contentType?: unknown }).contentType,
        )
    }
    if (candidate.type === 'tag') {
        return typeof (value as { tagId?: unknown }).tagId === 'string'
    }
    if (candidate.type === 'keyword') {
        return typeof (value as { text?: unknown }).text === 'string'
    }
    if (candidate.type === 'aiPrompt') {
        const aiPrompt = value as { prompt?: unknown; applyTo?: unknown }
        if (typeof aiPrompt.prompt !== 'string') {
            return false
        }
        return (
            aiPrompt.applyTo == null ||
            aiPrompt.applyTo === 'summary' ||
            aiPrompt.applyTo === 'fullContent'
        )
    }

    if (candidate.type === 'not') {
        return isAutoTaggingConditionExpression(
            (value as { child?: unknown }).child,
        )
    }

    if (candidate.type !== 'group') {
        return false
    }

    const group = value as { operator?: unknown; children?: unknown }
    return (
        (group.operator === 'AND' || group.operator === 'OR') &&
        Array.isArray(group.children) &&
        group.children.every(isAutoTaggingConditionExpression)
    )
}

export function collectAutoTaggingConditionTagIds(
    expression: AutoTaggingConditionExpression | null | undefined,
): string[] {
    const tagIds = new Set<string>()

    const visit = (node: AutoTaggingConditionExpression): void => {
        if (node.type === 'tag') {
            tagIds.add(node.tagId)
            return
        }
        if (node.type === 'not') {
            visit(node.child)
            return
        }
        if (node.type === 'group') {
            node.children.forEach(visit)
        }
    }

    if (expression) {
        visit(expression)
    }

    return [...tagIds]
}

export type ListAutoTaggingRulesInput = Record<string, never>

export type AutoTaggingRule = {
    id: string
    created_at: number
    updated_at: number
    tag_id: string | null
    add_tag_ids: string[]
    user_id: string
    enabled: boolean
    text_queries: string[]
    ai_prompt: string | null
    content_types: PersistedContentEntityType[]
    condition_expression: AutoTaggingConditionExpression | null
    missing_tag: boolean
}

export type ListAutoTaggingRulesOutput = {
    rules: AutoTaggingRule[]
}

export type CreateAutoTaggingRuleInput = {
    data: {
        id?: string
        tag_id?: string
        add_tag_ids?: string[]
        enabled?: boolean
        text_queries?: string[]
        ai_prompt?: string | null
        content_types?: PersistedContentEntityType[]
        condition_expression?: AutoTaggingConditionExpression | null
    }
}

export type CreateAutoTaggingRuleOutput = {
    ruleId: string
}

export type AutoTaggingBackfillTarget =
    | { type: 'content_entities'; content_entity_ids: string[] }
    | { type: 'view'; view_id: string }
    | {
          type: 'resources'
          include_library?: boolean
          tag_ids?: string[]
          view_ids?: string[]
          folder_ids?: string[]
      }
    | { type: 'library' }

export type AutoTaggingBackfillEstimateKind = 'exact' | 'estimated' | 'none'

export type GetAutoTaggingBackfillEstimateInput = {
    rule_id?: string
    target: AutoTaggingBackfillTarget
}

export type GetAutoTaggingBackfillEstimateOutput = {
    nonSelectorCount: number
    eligibleCount: number
    alreadyTaggedCount: number
    estimatedUsageMicros: number
    estimateKind: AutoTaggingBackfillEstimateKind
    remainingUsageMicros: number
    hasEnoughUsageBalance: boolean
}

export type EnqueueAutoTaggingBackfillInput = {
    rule_id: string
    target: AutoTaggingBackfillTarget
}

export type EnqueueAutoTaggingBackfillOutput = {
    success: boolean
    batchId: string
    queuedCount: number
    updatedCount: number
    skippedAlreadyTaggedCount: number
    estimate: GetAutoTaggingBackfillEstimateOutput
}

export type AutoTaggingBackfillQueueItem = {
    requestId: string
    contentEntityId: string
    contentType: string | null
    contentTitle: string
    ruleId: string
    ruleName: string
    overallStatus: 'queued' | 'running' | 'completed' | 'failed'
    autoTaggingStatus:
        | 'pending'
        | 'running'
        | 'completed'
        | 'failed'
        | 'skipped'
    error: string | null
    createdAt: string
    updatedAt: string
    finishedAt: string | null
}

export type ListAutoTaggingBackfillQueueInput = {
    limit?: number
    offset?: number
    includeCompleted?: boolean
}

export type ListAutoTaggingBackfillQueueOutput = {
    items: AutoTaggingBackfillQueueItem[]
    hasNextPage: boolean
    summary: {
        queued: number
        running: number
        completed: number
        failed: number
        total: number
    }
}

export type SweepAutoTaggingBackfillInput = {
    batchSize?: number
    claimBatchSize?: number
    refillBatchSize?: number
    concurrency?: number
    staleAfterMinutes?: number
}

export type SweepAutoTaggingBackfillOutput = {
    success: boolean
    claimed: number
    completed: number
    failed: number
}
