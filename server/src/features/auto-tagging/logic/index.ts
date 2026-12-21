import {
    getAutoTagPromptUsageMicros,
    USAGE_LIST_PRICE_MICROS,
} from '@app/common/features/entitlements/constants'
import type { BackendStorageModules } from '../../../storage/types'
import type {
    AutoTagContentContext,
    AutoTagRuleRow,
    AutoTaggingStorage,
} from '../storage'
import type {
    AutoTagClassificationResult,
    AutoTaggingAiServiceInterface,
} from '../contracts'
import type {
    AutoTaggingAiPromptApplyTo,
    AutoTaggingConditionExpression,
} from '@app/common/features/auto-tagging/types'
import type { PersistedContentEntityType } from '@app/common/features/page-interactions/content-entity-types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { needsRequiredMediaEnrichment } from '../../../utils/required-media-ready'
import {
    buildFullMatchText,
    getAutoTagContentContext,
    pickMetadataText,
} from './content-context'
import { matchesKeyword } from './keyword-match'

const AUTO_TAG_FULL_CONTENT_MAX_CHARS = 50_000
const AUTO_TAG_FULL_CONTENT_OUTPUT_TOKEN_BUFFER = 256

export type AutoTaggingLogicDeps = {
    storage: AutoTaggingStorage
    contentBodies: BackendStorageModules['contentBodies']
    aiService?: AutoTaggingAiServiceInterface
    getAiServiceForUser?: (userId: string) => AutoTaggingAiServiceInterface
    billingStorage: BackendStorageModules
}

export type ApplyAutoTaggingInput = {
    userId: string | null | undefined
    contentEntityId: string
    ruleIds?: string[]
}

export type ApplyAutoTaggingForUsersInput = {
    userIds: string[]
    contentEntityId: string
    ruleIds?: string[]
}

export type AutoTaggingAiEvaluation = {
    taskId: string
    ruleId: string
    shouldApply: boolean
    confidence: AutoTagClassificationResult[number]['confidence']
    reason: string
}

export type ApplyAutoTaggingResult = {
    appliedTagIds: string[]
    skippedAiReason?: string
    aiEvaluations: AutoTaggingAiEvaluation[]
}

function ruleAllowsContentType(
    rule: AutoTagRuleRow,
    contentType: string,
): boolean {
    return (
        rule.content_types.length === 0 ||
        rule.content_types.includes(contentType as PersistedContentEntityType)
    )
}

export function legacyRuleToConditionExpression(
    rule: AutoTagRuleRow,
): AutoTaggingConditionExpression | null {
    const contentTypeConditions: AutoTaggingConditionExpression[] =
        rule.content_types.map((contentType) => ({
            type: 'contentType' as const,
            contentType,
        }))
    const matchConditions: AutoTaggingConditionExpression[] = [
        ...normalizeRuleTextQueries(rule).map((text) => ({
            type: 'keyword' as const,
            text,
        })),
        ...(rule.ai_prompt?.trim()
            ? [{ type: 'aiPrompt' as const, prompt: rule.ai_prompt.trim() }]
            : []),
    ]
    const matchExpression =
        matchConditions.length === 0
            ? null
            : matchConditions.length === 1
              ? matchConditions[0]
              : ({
                    type: 'group',
                    operator: 'OR',
                    children: matchConditions,
                } satisfies AutoTaggingConditionExpression)
    const conditions: AutoTaggingConditionExpression[] = [
        ...(contentTypeConditions.length > 1
            ? [
                  {
                      type: 'group',
                      operator: 'OR',
                      children: contentTypeConditions,
                  } satisfies AutoTaggingConditionExpression,
              ]
            : contentTypeConditions),
        ...(matchExpression ? [matchExpression] : []),
    ]

    if (conditions.length === 0) {
        return null
    }
    return conditions.length === 1
        ? conditions[0]
        : { type: 'group', operator: 'AND', children: conditions }
}

function normalizeRuleTextQueries(rule: AutoTagRuleRow): string[] {
    return rule.text_queries
        .flatMap((entry) => entry.split(','))
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => entry.length > 0)
}

function appendTextWithinLimit(params: {
    currentText: string
    nextPart: string
    maxChars: number
}): string {
    const part = params.nextPart.trim()
    if (!part) {
        return params.currentText
    }
    const nextText =
        params.currentText.length > 0
            ? `${params.currentText}\n\n${part}`
            : part
    if (nextText.length <= params.maxChars) {
        return nextText
    }

    const remaining =
        params.maxChars -
        params.currentText.length -
        (params.currentText.length > 0 ? 2 : 0)
    if (remaining <= 0) {
        return params.currentText
    }
    return `${params.currentText}${params.currentText.length > 0 ? '\n\n' : ''}${part.slice(
        0,
        remaining,
    )}`
}

export function buildAiContext(params: {
    context: AutoTagContentContext
    /** Accepted for persisted legacy rules; classification always uses source content. */
    applyTo?: AutoTaggingAiPromptApplyTo
}): string {
    const titleParts = pickMetadataText(params.context.metadata, ['title'])
    const descriptionParts =
        params.context.contentType === 'web'
            ? pickMetadataText(params.context.metadata, ['description'])
            : []

    const allParts = [
        ...titleParts,
        ...descriptionParts,
        ...params.context.chunkTexts,
    ]
    const dedupedParts = [...new Set(allParts)]
    let text = ''

    for (const part of dedupedParts) {
        const nextText = appendTextWithinLimit({
            currentText: text,
            nextPart: part,
            maxChars: AUTO_TAG_FULL_CONTENT_MAX_CHARS,
        })
        text = nextText
        if (text.length >= AUTO_TAG_FULL_CONTENT_MAX_CHARS) {
            break
        }
    }

    return text
}

export function getPromptUsageMicrosForTasks(tasks: AiPromptTask[]): number {
    const totalPromptChars = tasks.reduce(
        (total, task) => total + task.prompt.length,
        0,
    )
    if (totalPromptChars === 0) {
        return 0
    }

    return getAutoTagPromptUsageMicros(totalPromptChars)
}

type ConditionEvaluation = boolean | 'needs-ai'

export type AiPromptTask = {
    taskId: string
    ruleId: string
    tagName: string
    prompt: string
    applyTo: AutoTaggingAiPromptApplyTo
    relevanceRubric: AutoTagRuleRow['relevance_rubric']
}

function buildAiPromptTaskId(params: { ruleId: string; path: string }): string {
    return `${params.ruleId}:${params.path}`
}

export function collectAiPromptTasks(params: {
    rule: AutoTagRuleRow
    expression: AutoTaggingConditionExpression | null | undefined
}): AiPromptTask[] {
    const tasks: AiPromptTask[] = []
    const visit = (
        node: AutoTaggingConditionExpression,
        path: string,
    ): void => {
        if (node.type === 'aiPrompt') {
            const prompt = node.prompt.trim()
            if (prompt.length > 0) {
                tasks.push({
                    taskId: buildAiPromptTaskId({
                        ruleId: params.rule.id,
                        path,
                    }),
                    ruleId: params.rule.id,
                    tagName: params.rule.add_tag_names.join(', '),
                    prompt,
                    applyTo: 'fullContent',
                    relevanceRubric: params.rule.relevance_rubric,
                })
            }
            return
        }
        if (node.type === 'not') {
            visit(node.child, `${path}.not`)
            return
        }
        if (node.type === 'group') {
            node.children.forEach((child, index) =>
                visit(child, `${path}.${index}`),
            )
        }
    }

    if (params.expression) {
        visit(params.expression, 'root')
    }

    return tasks
}

function estimateTokenCount(text: string): number {
    return (
        Math.ceil(text.length / 3) + AUTO_TAG_FULL_CONTENT_OUTPUT_TOKEN_BUFFER
    )
}

type AutoTagDecision = Pick<
    AutoTagClassificationResult[number],
    'confidence' | 'reason'
>

function mergeTagDecision(params: {
    tagDecisionById: Map<string, AutoTagDecision>
    tagIds: string[]
    decision: AutoTagDecision | undefined
}): void {
    if (params.decision == null) {
        return
    }

    for (const tagId of params.tagIds) {
        const existing = params.tagDecisionById.get(tagId)
        if (
            existing == null ||
            params.decision.confidence > existing.confidence
        ) {
            params.tagDecisionById.set(tagId, params.decision)
        }
    }
}

export function estimateFullContentUsageMicros(
    tasks: Array<AiPromptTask & { context: string }>,
): number {
    const estimatedTokens = tasks.reduce(
        (total, task) =>
            total + estimateTokenCount(`${task.prompt}\n\n${task.context}`),
        0,
    )
    return Math.ceil(
        (estimatedTokens / 1000) *
            USAGE_LIST_PRICE_MICROS.AI_USAGE_PER_1000_TOKENS,
    )
}

function evaluateConditionExpression(params: {
    expression: AutoTaggingConditionExpression | null
    context: AutoTagContentContext
    fullMatchText: string
    tagIds: Set<string>
    aiMatchedTaskIds?: Set<string>
    ruleId: string
    path?: string
}): ConditionEvaluation {
    const expression = params.expression
    const path = params.path ?? 'root'
    if (!expression) {
        return true
    }

    if (expression.type === 'contentType') {
        return params.context.contentType === expression.contentType
    }
    if (expression.type === 'tag') {
        return params.tagIds.has(expression.tagId)
    }
    if (expression.type === 'keyword') {
        return matchesKeyword(params.fullMatchText, expression.text)
    }
    if (expression.type === 'aiPrompt') {
        if (!expression.prompt.trim()) {
            return true
        }
        return params.aiMatchedTaskIds
            ? params.aiMatchedTaskIds.has(
                  buildAiPromptTaskId({ ruleId: params.ruleId, path }),
              )
            : 'needs-ai'
    }
    if (expression.type === 'not') {
        const child = evaluateConditionExpression({
            ...params,
            expression: expression.child,
            path: `${path}.not`,
        })
        return child === 'needs-ai' ? 'needs-ai' : !child
    }

    const children = expression.children.map((child, index) =>
        evaluateConditionExpression({
            ...params,
            expression: child,
            path: `${path}.${index}`,
        }),
    )
    if (expression.operator === 'AND') {
        if (children.some((child) => child === false)) {
            return false
        }
        return children.some((child) => child === 'needs-ai')
            ? 'needs-ai'
            : true
    }

    if (children.some((child) => child === true)) {
        return true
    }
    return children.some((child) => child === 'needs-ai') ? 'needs-ai' : false
}

export class AutoTaggingLogic {
    constructor(private readonly deps: AutoTaggingLogicDeps) {}

    async applyAutoTagging(
        input: ApplyAutoTaggingInput,
    ): Promise<ApplyAutoTaggingResult> {
        const userId = input.userId?.trim()
        if (!userId) {
            return { appliedTagIds: [], aiEvaluations: [] }
        }

        const [rules, context] = await Promise.all([
            input.ruleIds
                ? this.deps.storage.getEnabledRulesByIds({
                      userId,
                      ruleIds: input.ruleIds,
                  })
                : this.deps.storage.getActiveRules(userId),
            getAutoTagContentContext({
                storage: this.deps.storage,
                contentBodies: this.deps.contentBodies,
                userId,
                contentEntityId: input.contentEntityId,
            }),
        ])

        if (rules.length === 0) {
            return { appliedTagIds: [], aiEvaluations: [] }
        }
        if (!context) {
            throw new Error('Auto-tagging content could not be loaded')
        }

        return this.applyRulesForUser({
            userId,
            contentEntityId: input.contentEntityId,
            context,
            rules,
        })
    }

    async applyAutoTaggingForUsers(
        input: ApplyAutoTaggingForUsersInput,
    ): Promise<{
        appliedTagIdsByUserId: Record<string, string[]>
        skippedAiReasonsByUserId: Record<string, string>
    }> {
        const userIds = [
            ...new Set(
                input.userIds
                    .map((userId) => userId.trim())
                    .filter((userId) => userId.length > 0),
            ),
        ]
        if (userIds.length === 0) {
            return { appliedTagIdsByUserId: {}, skippedAiReasonsByUserId: {} }
        }

        const rulesByUserIdEntries = await Promise.all(
            userIds.map(
                async (userId) =>
                    [
                        userId,
                        input.ruleIds
                            ? await this.deps.storage.getEnabledRulesByIds({
                                  userId,
                                  ruleIds: input.ruleIds,
                              })
                            : await this.deps.storage.getActiveRules(userId),
                    ] as const,
            ),
        )

        const appliedTagIdsByUserId: Record<string, string[]> = {}
        const skippedAiReasonsByUserId: Record<string, string> = {}
        for (const [userId, rules] of rulesByUserIdEntries) {
            const context = await getAutoTagContentContext({
                storage: this.deps.storage,
                contentBodies: this.deps.contentBodies,
                userId,
                contentEntityId: input.contentEntityId,
            })
            if (!context) continue
            const result = await this.applyRulesForUser({
                userId,
                contentEntityId: input.contentEntityId,
                context,
                rules,
            })
            if (result.appliedTagIds.length > 0) {
                appliedTagIdsByUserId[userId] = result.appliedTagIds
            }
            if (result.skippedAiReason) {
                skippedAiReasonsByUserId[userId] = result.skippedAiReason
            }
        }

        return { appliedTagIdsByUserId, skippedAiReasonsByUserId }
    }

    private async applyRulesForUser(params: {
        userId: string
        contentEntityId: string
        context: AutoTagContentContext
        rules: AutoTagRuleRow[]
    }): Promise<ApplyAutoTaggingResult> {
        if (params.context.contentType === 'selector') {
            return { appliedTagIds: [], aiEvaluations: [] }
        }

        if (params.rules.length === 0) {
            return { appliedTagIds: [], aiEvaluations: [] }
        }
        if (
            needsRequiredMediaEnrichment({
                ...params.context.metadata,
                type: params.context.contentType,
            } as Partial<ContentEntity>)
        ) {
            throw new Error('Auto-tagging requires completed media enrichment')
        }

        const eligibleRules = params.rules.filter((rule) =>
            rule.condition_expression
                ? true
                : ruleAllowsContentType(rule, params.context.contentType),
        )
        if (eligibleRules.length === 0) {
            return { appliedTagIds: [], aiEvaluations: [] }
        }

        const fullMatchText = buildFullMatchText(params.context)
        const tagIds = new Set(
            await this.deps.storage.getContentTagIds({
                userId: params.userId,
                contentEntityId: params.contentEntityId,
            }),
        )
        const rulesWithExpressions = eligibleRules.map((rule) => ({
            rule,
            expression:
                rule.condition_expression ??
                legacyRuleToConditionExpression(rule),
        }))
        const preAiMatchedRules: AutoTagRuleRow[] = []
        const aiRules: AutoTagRuleRow[] = []
        for (const { rule, expression } of rulesWithExpressions) {
            const evaluation = evaluateConditionExpression({
                expression,
                context: params.context,
                fullMatchText,
                tagIds,
                ruleId: rule.id,
            })
            if (evaluation === true) {
                preAiMatchedRules.push(rule)
            } else if (evaluation === 'needs-ai') {
                aiRules.push(rule)
            }
        }

        const aiTasks = aiRules.flatMap((rule) =>
            collectAiPromptTasks({
                rule,
                expression:
                    rule.condition_expression ??
                    legacyRuleToConditionExpression(rule),
            }),
        )
        let aiMatchedTaskIds = new Set<string>()
        const aiDecisionByTaskId = new Map<string, AutoTagDecision>()
        let aiEvaluations: AutoTaggingAiEvaluation[] = []

        if (aiTasks.length > 0) {
            const contentContext = buildAiContext({ context: params.context })
            if (!contentContext.trim()) {
                throw new Error(
                    'Auto-tagging requires source text or completed media enrichment',
                )
            }
            const runnableTasks = aiTasks.map((task) => ({
                ...task,
                context: contentContext,
            }))
            const aiService =
                this.deps.getAiServiceForUser?.(params.userId) ??
                this.deps.aiService
            if (!aiService) {
                throw new Error('Auto-tagging AI service is not configured')
            }
            const aiResults = await aiService.classifyTags({
                tags: runnableTasks.map((task) => ({
                    taskId: task.taskId,
                    ruleId: task.ruleId,
                    tagName: task.tagName,
                    prompt: task.prompt,
                    ...(task.relevanceRubric
                        ? {
                              relevanceRubric: task.relevanceRubric,
                          }
                        : {}),
                    contentContext: task.context,
                })),
            })
            const evaluatedTaskIds = new Set(
                aiResults.map((result) => result.taskId),
            )
            if (
                aiResults.length !== runnableTasks.length ||
                runnableTasks.some((task) => !evaluatedTaskIds.has(task.taskId))
            ) {
                throw new Error(
                    'Auto-tagging did not evaluate every applicable AI rule',
                )
            }

            const billableAiResults: AutoTagClassificationResult = aiResults
            const rulesById = new Map(aiRules.map((rule) => [rule.id, rule]))
            await this.deps.storage.removeTagsFromContentEntity({
                userId: params.userId,
                contentEntityId: params.contentEntityId,
                tagIds: billableAiResults.flatMap((result) => {
                    const rule = rulesById.get(result.ruleId)
                    return rule?.relevance_rubric && !result.shouldApply
                        ? rule.add_tag_ids
                        : []
                }),
            })
            await this.deps.storage.upsertRelevanceClassifications({
                userId: params.userId,
                contentEntityId: params.contentEntityId,
                classifications: billableAiResults.flatMap((result) => {
                    const rule = rulesById.get(result.ruleId)
                    if (
                        !rule?.relevance_rubric ||
                        rule.classification_revision == null ||
                        !rule.relevance_view_id ||
                        !rule.relevance_ai_filter_id
                    ) {
                        return []
                    }
                    return [
                        {
                            ruleId: rule.id,
                            viewId: rule.relevance_view_id,
                            aiFilterId: rule.relevance_ai_filter_id,
                            revision: rule.classification_revision,
                            relevanceScore: result.relevanceScore ?? null,
                            explanation: result.reason,
                        },
                    ]
                }),
            })
            aiEvaluations = billableAiResults
                .filter(
                    (
                        result,
                    ): result is AutoTagClassificationResult[number] & {
                        taskId: string
                    } => typeof result.taskId === 'string',
                )
                .map((result) => ({
                    taskId: result.taskId,
                    ruleId: result.ruleId,
                    shouldApply: result.shouldApply,
                    confidence: result.confidence,
                    reason: result.reason,
                }))

            aiMatchedTaskIds = new Set(
                billableAiResults
                    .filter(
                        (
                            result,
                        ): result is AutoTagClassificationResult[number] & {
                            taskId: string
                        } =>
                            result.shouldApply &&
                            typeof result.taskId === 'string',
                    )
                    .map((result) => result.taskId),
            )
            for (const result of billableAiResults) {
                if (result.shouldApply && typeof result.taskId === 'string') {
                    aiDecisionByTaskId.set(result.taskId, {
                        confidence: result.confidence,
                        reason: result.reason,
                    })
                }
            }
        }

        const postAiMatchedRules = aiRules.filter((rule) => {
            const expression =
                rule.condition_expression ??
                legacyRuleToConditionExpression(rule)
            return (
                evaluateConditionExpression({
                    expression,
                    context: params.context,
                    fullMatchText,
                    tagIds,
                    aiMatchedTaskIds,
                    ruleId: rule.id,
                }) === true
            )
        })
        const tagDecisionById = new Map<string, AutoTagDecision>()
        for (const rule of postAiMatchedRules) {
            const decision = collectAiPromptTasks({
                rule,
                expression:
                    rule.condition_expression ??
                    legacyRuleToConditionExpression(rule),
            }).reduce<AutoTagDecision | undefined>((highestDecision, task) => {
                const taskDecision = aiDecisionByTaskId.get(task.taskId)
                if (taskDecision == null) {
                    return highestDecision
                }
                if (
                    highestDecision == null ||
                    taskDecision.confidence > highestDecision.confidence
                ) {
                    return taskDecision
                }
                return highestDecision
            }, undefined)

            mergeTagDecision({
                tagDecisionById,
                tagIds: rule.add_tag_ids,
                decision,
            })
        }
        const appliedTagIds = [
            ...new Set(
                [...preAiMatchedRules, ...postAiMatchedRules].flatMap(
                    (rule) => rule.add_tag_ids,
                ),
            ),
        ]
        await this.deps.storage.addTagsToContentEntity({
            userId: params.userId,
            contentEntityId: params.contentEntityId,
            tagIds: appliedTagIds,
            tagConfidences: Object.fromEntries(
                [...tagDecisionById].map(([tagId, decision]) => [
                    tagId,
                    decision.confidence,
                ]),
            ),
            tagReasons: Object.fromEntries(
                [...tagDecisionById].map(([tagId, decision]) => [
                    tagId,
                    decision.reason,
                ]),
            ),
            tagClassificationRevisions: Object.fromEntries(
                postAiMatchedRules.flatMap((rule) =>
                    rule.classification_revision == null
                        ? []
                        : rule.add_tag_ids.map((tagId) => [
                              tagId,
                              rule.classification_revision!,
                          ]),
                ),
            ),
        })

        return {
            appliedTagIds,
            aiEvaluations,
        }
    }
}
