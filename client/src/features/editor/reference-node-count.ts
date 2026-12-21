import type { JSONContent } from '@tiptap/react'

export function countReferenceNodes(
    node: JSONContent | JSONContent[] | null | undefined,
): number {
    if (!node) return 0
    if (Array.isArray(node)) {
        return node.reduce(
            (count, child) => count + countReferenceNodes(child),
            0,
        )
    }
    const isReferenceNode =
        node.type === 'mention' ||
        node.type === 'memex-reference' ||
        node.type === 'memex-inline-reference' ||
        node.type === 'memex-block-reference'
    return (
        (isReferenceNode ? 1 : 0) +
        countReferenceNodes(node.content as JSONContent[] | undefined)
    )
}

export function countRenderedReferenceNodes(
    wrapper: HTMLDivElement | null,
): number {
    if (wrapper == null) return 0
    const renderedReferenceRoots = new Set<Element>()
    for (const content of wrapper.querySelectorAll(
        '.memex-reference, [data-node-view-wrapper], [data-type="memex-reference"], [data-content-id], [data-selector-id], .memex-reference-pill, .memex-reference-title, .memex-reference-counter',
    )) {
        renderedReferenceRoots.add(
            content.closest('.memex-reference, [data-node-view-wrapper]') ??
                content,
        )
    }
    return renderedReferenceRoots.size
}
