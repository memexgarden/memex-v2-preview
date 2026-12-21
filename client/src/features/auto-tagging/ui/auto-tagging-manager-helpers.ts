import type {
    AutoTaggingRuleEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import {
    collectRuleConditions,
    type RuleConditionKind,
    type RuleExpression,
} from '@/features/core/ui/components/rules-designer/expression'
import type { AutoTaggingManagerState } from './auto-tagging-manager-state'

export const MISSING_TAG_ENABLE_MESSAGE =
    'This rule lost its tag. Choose a tag for it before you switch it on.'

export function formatItemCount(count: number): string {
    return `${count} ${count === 1 ? 'item' : 'items'}`
}

export function normalizeErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Something went wrong'
}

/**
 * The rule's tags that still exist. A rule can keep ids of deleted tags,
 * which show no pill and must not count as a selected tag.
 */
export function getExistingAddTagIds(
    state: Pick<AutoTaggingManagerState, 'addTagIds' | 'tags'>,
): string[] {
    return [...new Set(state.addTagIds)].filter((tagId) =>
        state.tags.some((tag) => tag.id === tagId),
    )
}

export const AUTO_TAGGING_RULE_KINDS: RuleConditionKind[] = [
    'ai',
    'keyword',
    'contentType',
]

export function upsertLocalTag(tags: TagEntity[], tag: TagEntity): TagEntity[] {
    const existingIndex = tags.findIndex((candidate) => candidate.id === tag.id)
    if (existingIndex >= 0) {
        return tags.map((candidate, index) =>
            index === existingIndex ? tag : candidate,
        )
    }
    return [...tags, tag].sort((a, b) => a.name.localeCompare(b.name))
}

export function filterSelectableTags(tags: TagEntity[]): TagEntity[] {
    return tags
        .filter((tag) => tag.special_type == null && tag.hidden !== true)
        .sort((a, b) => a.name.localeCompare(b.name))
}

export function getCurrentAiPromptCharacterCount(
    rulesExpression: RuleExpression | null,
): number {
    return collectRuleConditions(rulesExpression).reduce(
        (total, condition) =>
            total + (condition.type === 'ai' ? condition.prompt.length : 0),
        0,
    )
}

export function getTotalAiPromptCharacterCount(
    rules: AutoTaggingRuleEntity[],
    editingRuleId: string | null,
    rulesExpression: RuleExpression | null,
): number {
    return (
        rules
            .filter((rule) => rule.id !== editingRuleId)
            .reduce((total, rule) => total + (rule.ai_prompt?.length ?? 0), 0) +
        getCurrentAiPromptCharacterCount(rulesExpression)
    )
}

export function doesRuleUseAi(rulesExpression: RuleExpression | null): boolean {
    return collectRuleConditions(rulesExpression).some(
        (condition) =>
            condition.type === 'ai' && condition.prompt.trim().length > 0,
    )
}
