import type { PromptTemplate } from '@app/common/features/prompt-templates/storage/types'
import {
    createPromptTemplateContentFromText,
    getPromptTemplateContent,
    getPromptTemplateTextFromContent,
} from '@app/common/features/prompt-templates/utils'

export const DEFAULT_PROMPTS: Array<Omit<PromptTemplate, 'id' | 'orderPos'>> = [
    {
        title: 'Summarize page',
        promptText:
            'Summarize the key ideas of this page in a clear and concise bullet list.',
        promptContent: createPromptTemplateContentFromText(
            'Summarize the key ideas of this page in a clear and concise bullet list.',
        ),
        icon: '📝',
        model: null,
    },
    {
        title: 'Brainstorm follow-ups',
        promptText:
            'Suggest three follow-up questions or actions based on the current content.',
        promptContent: createPromptTemplateContentFromText(
            'Suggest three follow-up questions or actions based on the current content.',
        ),
        icon: '💡',
        model: null,
    },
    {
        title: 'Extract facts',
        promptText:
            'List the most important facts or figures mentioned here, including citations when possible.',
        promptContent: createPromptTemplateContentFromText(
            'List the most important facts or figures mentioned here, including citations when possible.',
        ),
        icon: '📌',
        model: null,
    },
]

const firstDefaultPrompt = DEFAULT_PROMPTS[0]

export const DEFAULT_PROMPT_TEMPLATE_FALLBACK_TEXT =
    getPromptTemplateTextFromContent(
        getPromptTemplateContent(firstDefaultPrompt),
    ).trim() || firstDefaultPrompt.promptText.trim()
