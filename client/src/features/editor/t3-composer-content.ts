// Adapted from T3 Code 7ddc81d6: composerInlineTokenPaste.ts readPastedPlainText,
// ComposerPromptEditorTiptap.tsx insertMarkdownParagraphs/handlePaste/handleCopyCut,
// composer-rich-text-doc.ts buildTiptapContent's literal-text branch,
// and lib/composerContextReferences.ts inlineContextReferenceReplacement.
// Copyright (c) 2026 T3 Tools Inc., MIT; see ../agent-chat/ui/t3code.LICENSE.
// Memex keeps its JSON schema, reference attributes and rich-note clipboard format.
import type { Content, JSONContent } from '@tiptap/core'
import type { Node as ProseMirrorNode, Slice } from 'prosemirror-model'
import { INLINE_CHIP_NODE_NAMES } from './t3-composer-keyboard'
import { convertStorageContentToRuntime } from './reference-utils'

export function convertEditorContentToRuntime(
    context: 'notes' | 'agent-chat' | undefined,
    ...params: Parameters<typeof convertStorageContentToRuntime>
): Content {
    const content = convertStorageContentToRuntime(...params)
    return context === 'agent-chat'
        ? compactComposerReferences(content)
        : content
}

export function readPastedPlainText(
    clipboardData: Pick<DataTransfer, 'getData'>,
): string {
    return clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
}

export function compactComposerReferences(content: Content): Content {
    if (content == null || typeof content === 'string') return content
    const transformNode = (
        node: JSONContent,
        parentType?: string,
    ): JSONContent => {
        if (
            node.type === 'memex-inline-reference' ||
            node.type === 'memex-block-reference'
        ) {
            const reference = {
                ...node,
                type: 'memex-inline-reference',
                attrs: { ...node.attrs, renderType: 'small' },
            }
            return parentType &&
                !['paragraph', 'heading', 'codeBlock'].includes(parentType)
                ? { type: 'paragraph', content: [reference] }
                : reference
        }
        return node.content
            ? {
                  ...node,
                  content: node.content.map((child) =>
                      transformNode(child, node.type),
                  ),
              }
            : node
    }
    return Array.isArray(content)
        ? content.map((node) => transformNode(node, 'doc'))
        : transformNode(content)
}

export function composerParagraphInsertion(
    content: JSONContent[],
): JSONContent[] {
    return content.length === 1 && content[0]?.type === 'paragraph'
        ? (content[0].content ?? [])
        : content
}

export function plainTextParagraphInsertion(text: string): JSONContent[] {
    return composerParagraphInsertion(
        text.split('\n').map((line) => ({
            type: 'paragraph',
            ...(line ? { content: [{ type: 'text', text: line }] } : {}),
        })),
    )
}

export function inlineChipInsertion(
    doc: ProseMirrorNode,
    range: { from: number; to: number },
    content: JSONContent[],
): { range: { from: number; to: number }; content: JSONContent[] } {
    const nextContent = [...content]
    const startsWithChip = INLINE_CHIP_NODE_NAMES.has(content[0]?.type ?? '')
    const endsWithChip = INLINE_CHIP_NODE_NAMES.has(content.at(-1)?.type ?? '')
    const $from = doc.resolve(range.from)
    const $to = doc.resolve(range.to)
    const before = $from.parent.inlineContent
        ? $from.parent.textBetween(0, $from.parentOffset, undefined, '\uFFFC')
        : ''
    const after = $to.parent.inlineContent
        ? $to.parent.textBetween(
              $to.parentOffset,
              $to.parent.content.size,
              undefined,
              '\uFFFC',
          )
        : ''
    if (startsWithChip && before.length > 0 && !/\s/.test(before.at(-1)!)) {
        nextContent.unshift({ type: 'text', text: ' ' })
    }
    if (endsWithChip) nextContent.push({ type: 'text', text: ' ' })
    return {
        range: {
            from: range.from,
            to: range.to + (endsWithChip && after.startsWith(' ') ? 1 : 0),
        },
        content: nextContent,
    }
}

export function clipboardContainsReferences(slice: Slice): boolean {
    let found = false
    slice.content.descendants((node) => {
        if (
            INLINE_CHIP_NODE_NAMES.has(node.type.name) ||
            node.type.name === 'memex-block-reference'
        ) {
            found = true
        }
        return !found
    })
    return found
}

export function serializeComposerClipboardText(slice: Slice): string {
    return slice.content.textBetween(0, slice.content.size, '\n', (node) => {
        if (node.type.name === 'hardBreak') return '\n'
        for (const key of [
            'title',
            'fallbackName',
            'label',
            'alt',
            'url',
            'contentId',
            'userId',
        ]) {
            const value: unknown = node.attrs[key]
            if (typeof value === 'string' && value.length > 0) {
                return value
            }
        }
        return node.textContent
    })
}
