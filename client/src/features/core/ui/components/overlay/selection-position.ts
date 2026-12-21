import {
    autoUpdate,
    computePosition,
    flip,
    inline,
    offset,
    shift,
    type VirtualElement,
} from '@floating-ui/dom'
import type { Placement } from './logic'

export type SelectionAnchor = VirtualElement

export function observeSelectionPosition(
    reference: SelectionAnchor,
    floatingElement: HTMLElement,
    update: () => void,
    options?: {
        ancestorScroll: boolean
        elementResize: boolean
        layoutShift: boolean
    },
): () => void {
    return autoUpdate(reference, floatingElement, update, options)
}

export function positionSelectionOverlay(
    reference: SelectionAnchor,
    floatingElement: HTMLElement,
    placement: Placement,
) {
    return computePosition(reference, floatingElement, {
        placement,
        middleware: [offset(10), inline(), flip(), shift({ padding: 10 })],
        strategy: 'fixed',
    })
}

export function positionSelectionUndoOverlay(
    reference: SelectionAnchor,
    floatingElement: HTMLElement,
) {
    return computePosition(reference, floatingElement, {
        placement: 'top-start',
        middleware: [offset(0)],
        strategy: 'fixed',
    })
}
