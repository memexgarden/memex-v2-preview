import type { Element, Root, RootContent } from 'hast'
import { STORED_REFERENCE_TOKEN_REGEX } from '@app/common/features/ai-chat/utils/reference-tokens'

declare module 'hast' {
    interface ElementData {
        memexReferenceId?: string
    }
}

export function getMemexReferenceId(
    node: Element | undefined,
): string | undefined {
    return node?.data?.memexReferenceId
}

export function rehypeMemexReferences() {
    return (tree: Root) => {
        const visit = (node: Root | RootContent): void => {
            if (node.type === 'root') {
                node.children.forEach(visit)
                return
            }
            if (!('children' in node)) return
            if (
                node.type === 'element' &&
                ['pre', 'code', 'a'].includes(node.tagName)
            )
                return
            const children: typeof node.children = []
            for (const child of node.children) {
                if (child.type !== 'text') {
                    visit(child)
                    children.push(child)
                    continue
                }
                let offset = 0
                for (const match of child.value.matchAll(
                    STORED_REFERENCE_TOKEN_REGEX,
                )) {
                    const index = match.index ?? 0
                    if (index > offset)
                        children.push({
                            type: 'text',
                            value: child.value.slice(offset, index),
                        })
                    const contentId = match[1].trim()
                    children.push({
                        type: 'element',
                        tagName: 'a',
                        properties: {},
                        data: { memexReferenceId: contentId },
                        children: [{ type: 'text', value: contentId }],
                    })
                    offset = index + match[0].length
                }
                if (offset === 0) children.push(child)
                else if (offset < child.value.length)
                    children.push({
                        type: 'text',
                        value: child.value.slice(offset),
                    })
            }
            node.children = children
        }
        visit(tree)
    }
}

export function rehypeMarkdownSourcePositions() {
    return (tree: Root) => {
        const visit = (node: Root | RootContent): void => {
            if (node.type === 'element' && node.position != null) {
                node.properties.dataSourceStart = node.position.start.offset
                node.properties.dataSourceEnd = node.position.end.offset
            }
            if ('children' in node) node.children.forEach(visit)
        }
        visit(tree)
    }
}

export function rehypeSearchableText() {
    return (tree: Root) => {
        const visit = (node: Root | RootContent): void => {
            if (!('children' in node)) return
            if (
                node.type === 'element' &&
                (['pre', 'code'].includes(node.tagName) ||
                    getMemexReferenceId(node) != null)
            )
                return
            node.children = node.children.map((child) => {
                if (child.type !== 'text') {
                    visit(child)
                    return child
                }
                return {
                    type: 'element',
                    tagName: 'span',
                    properties: { dataMarkdownText: true },
                    children: [child],
                } satisfies Element
            })
        }
        visit(tree)
    }
}
