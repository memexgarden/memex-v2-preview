import type { OpenRouterUsageMetadata } from '~/features/open-router/types'
import type { AutoTagClassificationResult } from '../contracts'
import type { RelevanceRubric } from '@app/common/features/auto-tagging/types'
import {
    confidenceBandFromPercentage,
    type AutoTagConfidenceBand,
} from './confidence-band'

type Payload = { confidence?: unknown; reason?: unknown }
type Parsed = { payload: Payload; confidence: AutoTagConfidenceBand }
const isRecord = (value: unknown): value is Record<string, unknown> =>
    value != null && typeof value === 'object' && !Array.isArray(value)
const normalizeConfidence = (value: unknown): Parsed['confidence'] | null => {
    const confidenceText =
        typeof value === 'string' ? value.trim().replace(/%$/, '').trim() : ''
    const percentage =
        typeof value === 'number'
            ? value
            : confidenceText
              ? Number(confidenceText)
              : Number.NaN
    if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
        return null
    }
    return confidenceBandFromPercentage(percentage)
}
const collect = (value: unknown, output: Parsed[]): void => {
    if (Array.isArray(value)) {
        value.forEach((item) => collect(item, output))
        return
    }
    if (!isRecord(value)) return
    if (Object.hasOwn(value, 'confidence')) {
        const confidence = normalizeConfidence(value.confidence)
        if (confidence != null) output.push({ payload: value, confidence })
    }
    Object.values(value).forEach((item) => collect(item, output))
}

export function parseAutoTaggingPayload(params: {
    content: string
    expectedTaskId?: string
    expectedRuleId: string
    usage?: OpenRouterUsageMetadata
    relevanceRubric?: RelevanceRubric
}): AutoTagClassificationResult[number] {
    let parsed: unknown
    try {
        parsed = JSON.parse(params.content)
    } catch {
        throw new Error('Invalid auto-tagging response JSON')
    }
    if (params.relevanceRubric) {
        if (!isRecord(parsed)) {
            throw new Error('Invalid relevance grading response object')
        }
        if (
            parsed.taskId !== params.expectedTaskId ||
            parsed.ruleId !== params.expectedRuleId
        ) {
            throw new Error('Relevance grading response identity mismatch')
        }
        const value = parsed.relevanceScore
        const relevanceScore =
            value === null
                ? null
                : Number.isInteger(value) &&
                    typeof value === 'number' &&
                    value >= 1 &&
                    value <= 5
                  ? (value as 1 | 2 | 3 | 4 | 5)
                  : undefined
        if (relevanceScore === undefined) {
            throw new Error('Invalid relevance grading score value')
        }
        const reason =
            typeof parsed.reason === 'string' ? parsed.reason.trim() : ''
        if (!reason || Array.from(reason).length > 300) {
            throw new Error(
                'Relevance grading reason must contain at most 300 characters',
            )
        }
        return {
            taskId: params.expectedTaskId,
            ruleId: params.expectedRuleId,
            shouldApply: relevanceScore != null,
            confidence: relevanceScore ?? -1,
            ...(relevanceScore == null ? {} : { relevanceScore }),
            reason,
            usage: params.usage,
        }
    }

    const candidates: Parsed[] = []
    collect(parsed, candidates)
    const selected = candidates[0]
    if (!selected)
        throw new Error('Invalid auto-tagging response confidence value')
    const reason =
        typeof selected.payload.reason === 'string'
            ? selected.payload.reason.trim()
            : ''
    if (!reason) throw new Error('Invalid auto-tagging response reason value')
    return {
        taskId: params.expectedTaskId,
        ruleId: params.expectedRuleId,
        shouldApply: selected.confidence > 0,
        confidence: selected.confidence,
        reason,
        usage: params.usage,
    }
}
