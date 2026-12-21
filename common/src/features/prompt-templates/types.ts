/** `xhigh` and `max` only for provider models that list them. */
export type AIThinkingLevel =
    | 'auto'
    | 'off'
    | 'low'
    | 'medium'
    | 'high'
    | 'xhigh'
    | 'max'

export const normalizeAIThinkingLevel = (
    value: unknown,
): AIThinkingLevel | null =>
    value === 'auto' ||
    value === 'off' ||
    value === 'low' ||
    value === 'medium' ||
    value === 'high' ||
    value === 'xhigh' ||
    value === 'max'
        ? value
        : null

export interface PromptTemplateModel {
    id: string
    name: string
}
