import type { JSONContent } from '@app/common/types/tiptap-json-content'
import type { PromptTemplate } from './storage/types'

export const EMPTY_PROMPT_TEMPLATE_CONTENT: JSONContent = {
    type: 'doc',
    content: [],
}

const isJsonContentObject = (value: unknown): value is JSONContent =>
    !!value && typeof value === 'object' && !Array.isArray(value)

export const createPromptTemplateContentFromText = (
    text: string,
): JSONContent => {
    const blocks = text
        .split(/\n+/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)

    if (blocks.length === 0) {
        return EMPTY_PROMPT_TEMPLATE_CONTENT
    }

    return {
        type: 'doc',
        content: blocks.map((block) => ({
            type: 'paragraph',
            content: [{ type: 'text', text: block }],
        })),
    }
}

export const normalizePromptTemplateContent = (
    content: unknown,
    fallbackText = '',
): JSONContent => {
    if (!isJsonContentObject(content)) {
        return createPromptTemplateContentFromText(fallbackText)
    }

    return {
        ...content,
        content: Array.isArray(content.content) ? content.content : [],
    }
}

export const getPromptTemplateContent = (
    template: Pick<PromptTemplate, 'promptContent' | 'promptText'>,
): JSONContent =>
    normalizePromptTemplateContent(template.promptContent, template.promptText)

const extractPlainTextFromNode = (
    node: JSONContent | JSONContent[] | string | null | undefined,
): string => {
    if (!node) {
        return ''
    }

    if (typeof node === 'string') {
        return node
    }

    if (Array.isArray(node)) {
        return node.map((child) => extractPlainTextFromNode(child)).join('')
    }

    if (node.type === 'text') {
        return typeof node.text === 'string' ? node.text : ''
    }

    if (node.type === 'hardBreak') {
        return '\n'
    }

    const childText = extractPlainTextFromNode(node.content)
    if (node.type === 'paragraph' || node.type === 'heading') {
        return childText.length > 0 ? `${childText}\n` : ''
    }

    return childText
}

export const getPromptTemplateTextFromContent = (
    content: JSONContent,
): string => extractPlainTextFromNode(content).trim()
