import type { TagEntity } from '@app/common/features/page-interactions/types'
import type { AutoTaggingConditionExpression } from '@app/common/features/auto-tagging/types'
import {
    ruleExpressionToText,
    type RuleExpression,
} from '@/features/core/ui/components/rules-designer/expression'

export function autoTaggingToRules(
    expression: AutoTaggingConditionExpression | null,
): RuleExpression | null {
    if (!expression) return null
    if (expression.type === 'group') {
        return {
            type: 'group',
            operator: expression.operator,
            children: expression.children
                .map(autoTaggingToRules)
                .filter((child): child is RuleExpression => child != null),
        }
    }
    if (expression.type === 'not') {
        const child = autoTaggingToRules(expression.child)
        return child ? { type: 'not', child } : null
    }
    if (expression.type === 'aiPrompt') {
        return {
            type: 'ai',
            prompt: expression.prompt,
            ...(expression.applyTo ? { applyTo: expression.applyTo } : {}),
        }
    }
    if (expression.type === 'keyword') {
        return { type: 'keyword', text: expression.text }
    }
    if (expression.type === 'tag') {
        return { type: 'tag', tagId: expression.tagId }
    }
    return { type: 'contentType', contentType: expression.contentType }
}

export function rulesToAutoTagging(
    rules: RuleExpression | null,
): AutoTaggingConditionExpression | null {
    if (!rules) return null
    if (rules.type === 'group' && rules.children.length === 1) {
        return rulesToAutoTagging(rules.children[0])
    }
    if (rules.type === 'group') {
        return {
            type: 'group',
            operator: rules.operator,
            children: rules.children
                .map(rulesToAutoTagging)
                .filter(
                    (child): child is AutoTaggingConditionExpression =>
                        child != null,
                ),
        }
    }
    if (rules.type === 'not') {
        const child = rulesToAutoTagging(rules.child)
        return child ? { type: 'not', child } : null
    }
    if (rules.type === 'ai') {
        return {
            type: 'aiPrompt',
            prompt: rules.prompt.trim(),
            ...(rules.applyTo ? { applyTo: rules.applyTo } : {}),
        }
    }
    if (rules.type === 'keyword') {
        return { type: 'keyword', text: rules.text.trim() }
    }
    if (rules.type === 'tag') return { type: 'tag', tagId: rules.tagId }
    if (rules.type === 'contentType') {
        return { type: 'contentType', contentType: rules.contentType }
    }
    return null
}

/** A stored rule in the rules designer's text form, for rule lists. */
export function getAutoTaggingRuleText(
    expression: AutoTaggingConditionExpression | null,
    tags: readonly TagEntity[],
): string {
    return ruleExpressionToText(autoTaggingToRules(expression), tags)
}
