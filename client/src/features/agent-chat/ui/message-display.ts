import type { JSONContent } from '@tiptap/react'

export function hasNonWhitespaceText(node: JSONContent): boolean {
    if (node.type === 'text') {
        return typeof node.text === 'string' && node.text.trim().length > 0
    }

    return node.content?.some(hasNonWhitespaceText) ?? false
}

export function shouldSuppressErrorBodyMarkdown(params: {
    text: string
    error?: string
    displayedError?: string
}): boolean {
    if (!params.error) return false
    const trimmedText = params.text.trim()
    if (!trimmedText) return true
    if (trimmedText === params.error.trim()) return true
    if (params.displayedError && trimmedText === params.displayedError.trim()) {
        return true
    }
    return false
}

export const AI_CHAT_THREAD_SKELETON_BLOCK_PATTERNS = [
    ['78%', '92%', '84%', '56%'],
    ['64%', '88%', '73%'],
    ['90%', '76%', '82%', '68%', '42%'],
    ['72%', '95%', '61%', '80%'],
    ['86%', '69%', '91%'],
]

export const AI_CHAT_THREAD_SKELETON_BLOCKS = Array.from(
    { length: 20 },
    (_, blockIndex) =>
        AI_CHAT_THREAD_SKELETON_BLOCK_PATTERNS[
            blockIndex % AI_CHAT_THREAD_SKELETON_BLOCK_PATTERNS.length
        ],
)
