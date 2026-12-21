import type { JSONContent } from '@app/common/types/tiptap-json-content'
import type { AIThinkingLevel, PromptTemplateModel } from '../types'

export {
    normalizeAIThinkingLevel,
    type AIThinkingLevel,
    type PromptTemplateModel,
} from '../types'

export const AI_THINKING_LEVEL_LABELS: Record<AIThinkingLevel, string> = {
    auto: 'Auto',
    off: 'Off',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'Extra High',
    max: 'Max',
}

export const AI_THINKING_LEVEL_OPTIONS: Array<{
    value: AIThinkingLevel
    label: string
}> = [
    { value: 'auto', label: AI_THINKING_LEVEL_LABELS.auto },
    { value: 'off', label: AI_THINKING_LEVEL_LABELS.off },
    { value: 'low', label: AI_THINKING_LEVEL_LABELS.low },
    { value: 'medium', label: AI_THINKING_LEVEL_LABELS.medium },
    { value: 'high', label: AI_THINKING_LEVEL_LABELS.high },
    { value: 'xhigh', label: AI_THINKING_LEVEL_LABELS.xhigh },
    { value: 'max', label: AI_THINKING_LEVEL_LABELS.max },
]

export type PromptTemplateCollectionId = 'aiChat'

// TODO: Properly extend DBDocument type
export interface PromptTemplate {
    id: string
    collectionId?: PromptTemplateCollectionId
    title: string
    promptText: string
    promptContent: JSONContent
    orderPos: number
    icon: string
    model: PromptTemplateModel | null
    thinkingLevel?: AIThinkingLevel | null
    category?: string
    isFavorite?: boolean
    isReadonly?: boolean
    created_at?: number
    updated_at?: number
    deleted_at?: number | null
}
