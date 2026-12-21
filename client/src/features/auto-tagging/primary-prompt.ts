import type {
    AutoTaggingAiPromptApplyTo,
    AutoTaggingConditionExpression,
} from '@app/common/features/auto-tagging/types'

export function splitPrimaryPrompt(
    expression: AutoTaggingConditionExpression | null,
): {
    prompt: string
    operator: 'AND' | 'OR'
    applyTo?: AutoTaggingAiPromptApplyTo
    advancedExpression: AutoTaggingConditionExpression | null
} {
    if (expression?.type === 'aiPrompt') {
        return {
            prompt: expression.prompt,
            operator: 'OR',
            applyTo: expression.applyTo,
            advancedExpression: null,
        }
    }

    if (expression?.type === 'group') {
        const promptIndex = expression.children.findIndex(
            (child) => child.type === 'aiPrompt',
        )
        if (promptIndex >= 0) {
            const prompt = expression.children[promptIndex]
            const remaining = expression.children.filter(
                (_, index) => index !== promptIndex,
            )
            return {
                prompt: prompt.type === 'aiPrompt' ? prompt.prompt : '',
                operator: expression.operator,
                applyTo:
                    prompt.type === 'aiPrompt' ? prompt.applyTo : undefined,
                advancedExpression:
                    remaining.length > 1
                        ? { ...expression, children: remaining }
                        : (remaining[0] ?? null),
            }
        }
    }

    return { prompt: '', operator: 'OR', advancedExpression: expression }
}

export function joinPrimaryPrompt(params: {
    prompt: string
    operator: 'AND' | 'OR'
    applyTo?: AutoTaggingAiPromptApplyTo
    advancedExpression: AutoTaggingConditionExpression | null
}): AutoTaggingConditionExpression | null {
    const prompt = params.prompt.trim()
    if (!prompt) return params.advancedExpression
    const primary: AutoTaggingConditionExpression = {
        type: 'aiPrompt',
        prompt,
        ...(params.applyTo ? { applyTo: params.applyTo } : {}),
    }
    return params.advancedExpression
        ? {
              type: 'group',
              operator: params.operator,
              children: [primary, params.advancedExpression],
          }
        : primary
}

export function collectAutoTaggingAiPrompts(
    expression: AutoTaggingConditionExpression | null,
): string[] {
    if (!expression) return []
    if (expression.type === 'aiPrompt') return [expression.prompt]
    if (expression.type === 'group') {
        return expression.children.flatMap(collectAutoTaggingAiPrompts)
    }
    if (expression.type === 'not') {
        return collectAutoTaggingAiPrompts(expression.child)
    }
    return []
}
