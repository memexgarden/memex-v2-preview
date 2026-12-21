import type { VirtualAnchor } from '@/features/core/ui/components/overlay'

type RangeClientRects = ReturnType<NonNullable<VirtualAnchor['getClientRects']>>
type ReferenceRect = ReturnType<VirtualAnchor['getBoundingClientRect']>

type RangeLike = {
    getBoundingClientRect: Range['getBoundingClientRect']
    getClientRects: () => RangeClientRects
    commonAncestorContainer?: Node
}

export function getHighlightingTooltipPlacement(_params: {
    isDrawingSelector: boolean
    isImageSelector: boolean
    isPendingPdfImageSelection: boolean
}): 'top' | 'bottom' {
    return 'bottom'
}

export function getSelectionRangeContextElement(
    range: RangeLike,
): Element | undefined {
    const contextNode = range.commonAncestorContainer

    if (!contextNode) {
        return undefined
    }

    if (contextNode.nodeType === 1) {
        return contextNode as Element
    }

    return contextNode.parentElement ?? undefined
}

function getBottomSelectionRect(range: RangeLike): ReferenceRect {
    const clientRects = Array.from(range.getClientRects()).filter(
        (rect) => rect.width > 0 || rect.height > 0,
    )

    if (clientRects.length === 0) {
        return range.getBoundingClientRect()
    }

    return clientRects.reduce((bottomRect, rect) =>
        rect.bottom > bottomRect.bottom ? rect : bottomRect,
    )
}

export function createSelectionRangeVirtualElement(
    range: RangeLike,
    includeAllLines = false,
): VirtualAnchor {
    const contextElement = getSelectionRangeContextElement(range)

    // Inline positioning needs both ends of a wrapped selection when it
    // flips from below the last line to above the first.
    if (includeAllLines) {
        return {
            getBoundingClientRect: () => range.getBoundingClientRect(),
            getClientRects: () => range.getClientRects(),
            ...(contextElement ? { contextElement } : {}),
        }
    }

    return {
        getBoundingClientRect: () => getBottomSelectionRect(range),
        getClientRects: () => [getBottomSelectionRect(range)],
        ...(contextElement ? { contextElement } : {}),
    }
}
