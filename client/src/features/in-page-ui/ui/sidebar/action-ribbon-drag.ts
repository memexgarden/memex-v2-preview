import type { ActionRibbonItemId } from '@app/common/features/users/types'
import { normalizeActionRibbonOrder } from '@app/common/features/users/settings-storage'
import {
    ACTION_RIBBON_DRAG_THRESHOLD_PX,
    ACTION_RIBBON_SETTLE_ANIMATION_MS,
    type ActionRibbonPointerEvent,
} from './sidebar-constants'

export type ActionRibbonDrag = {
    pointerId: number
    itemId: ActionRibbonItemId
    element: HTMLElement
    startX: number
    startLeft: number
    firstLeft: number
    gap: number
    widths: Map<ActionRibbonItemId, number>
    elements: Map<ActionRibbonItemId, HTMLElement>
    fullOrder: ActionRibbonItemId[]
    visibleOrder: ActionRibbonItemId[]
    offsetX: number
    isDragging: boolean
}

function getActionRibbonSlotLeft(
    drag: ActionRibbonDrag,
    order: ActionRibbonItemId[],
    itemId: ActionRibbonItemId,
) {
    let left = drag.firstLeft
    for (const id of order) {
        if (id === itemId) {
            return left
        }
        left += (drag.widths.get(id) ?? 0) + drag.gap
    }
    return left
}

function prefersReducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function resetActionRibbonDragElement(drag: ActionRibbonDrag) {
    drag.element.style.transform = ''
    drag.element.style.position = ''
    drag.element.style.zIndex = ''
}

export function mergeVisibleActionRibbonOrder(
    currentOrder: ActionRibbonItemId[],
    visibleOrder: ActionRibbonItemId[],
): ActionRibbonItemId[] {
    const normalizedCurrentOrder = normalizeActionRibbonOrder(currentOrder)
    const currentOrderIds = new Set(normalizedCurrentOrder)
    const uniqueVisibleOrder = visibleOrder.filter(
        (id, index) =>
            currentOrderIds.has(id) && visibleOrder.indexOf(id) === index,
    )
    const visibleIds = new Set(uniqueVisibleOrder)
    let visibleIndex = 0
    return normalizedCurrentOrder.map((id) =>
        visibleIds.has(id) ? (uniqueVisibleOrder[visibleIndex++] ?? id) : id,
    )
}

export function createActionRibbonDrag(
    event: ActionRibbonPointerEvent,
    itemId: ActionRibbonItemId,
    fullOrder: ActionRibbonItemId[],
    visibleOrder: ActionRibbonItemId[],
): ActionRibbonDrag | null {
    const group = event.currentTarget.parentElement
    if (group == null) {
        return null
    }
    const elements = new Map<ActionRibbonItemId, HTMLElement>()
    group
        .querySelectorAll<HTMLElement>(':scope > [data-action-ribbon-id]')
        .forEach((element) => {
            const id = element.dataset.actionRibbonId as ActionRibbonItemId
            if (visibleOrder.includes(id)) {
                elements.set(id, element)
            }
        })
    const orderedElements = visibleOrder.flatMap((id) => {
        const element = elements.get(id)
        return element == null ? [] : [element]
    })
    const [first, second] = orderedElements
    if (first == null) {
        return null
    }
    return {
        pointerId: event.pointerId,
        itemId,
        element: event.currentTarget,
        startX: event.clientX,
        startLeft: event.currentTarget.offsetLeft,
        firstLeft: first.offsetLeft,
        gap:
            second == null
                ? 0
                : second.offsetLeft - (first.offsetLeft + first.offsetWidth),
        widths: new Map(
            visibleOrder.map((id) => [id, elements.get(id)?.offsetWidth ?? 0]),
        ),
        elements,
        fullOrder,
        visibleOrder,
        offsetX: 0,
        isDragging: false,
    }
}

export function updateActionRibbonDrag(
    drag: ActionRibbonDrag,
    event: ActionRibbonPointerEvent,
    callbacks: {
        onStartReorder: () => void
        onPreviewOrder: (
            fullOrder: ActionRibbonItemId[],
            visibleOrder: ActionRibbonItemId[],
        ) => ActionRibbonItemId[]
    },
): void {
    const deltaX = event.clientX - drag.startX
    if (!drag.isDragging) {
        if (Math.abs(deltaX) < ACTION_RIBBON_DRAG_THRESHOLD_PX) {
            return
        }
        drag.isDragging = true
        drag.element.setPointerCapture(event.pointerId)
        drag.element.style.position = 'relative'
        drag.element.style.zIndex = '1'
        callbacks.onStartReorder()
    }

    const previousOrder = drag.visibleOrder
    const nextOrder = [...previousOrder]
    const draggedLeft = drag.startLeft + deltaX
    const draggedCenter = draggedLeft + (drag.widths.get(drag.itemId) ?? 0) / 2
    const getCenter = (order: ActionRibbonItemId[], id: ActionRibbonItemId) =>
        getActionRibbonSlotLeft(drag, order, id) +
        (drag.widths.get(id) ?? 0) / 2
    for (;;) {
        const index = nextOrder.indexOf(drag.itemId)
        const next = nextOrder[index + 1]
        const previous = nextOrder[index - 1]
        if (next != null && draggedCenter > getCenter(nextOrder, next)) {
            nextOrder[index] = next
            nextOrder[index + 1] = drag.itemId
            continue
        }
        if (
            previous != null &&
            draggedCenter < getCenter(nextOrder, previous)
        ) {
            nextOrder[index] = previous
            nextOrder[index - 1] = drag.itemId
            continue
        }
        break
    }

    if (nextOrder.some((id, index) => id !== previousOrder[index])) {
        const shouldAnimate = !prefersReducedMotion()
        for (const id of nextOrder) {
            const element = drag.elements.get(id)
            const shift =
                getActionRibbonSlotLeft(drag, previousOrder, id) -
                getActionRibbonSlotLeft(drag, nextOrder, id)
            if (id === drag.itemId || element == null || shift === 0) {
                continue
            }
            if (shouldAnimate) {
                element.animate(
                    [
                        { transform: `translateX(${shift}px)` },
                        { transform: 'none' },
                    ],
                    {
                        duration: ACTION_RIBBON_SETTLE_ANIMATION_MS,
                        easing: 'ease-out',
                    },
                )
            }
        }
        drag.visibleOrder = nextOrder
        drag.fullOrder = callbacks.onPreviewOrder(drag.fullOrder, nextOrder)
    }

    drag.offsetX =
        draggedLeft -
        getActionRibbonSlotLeft(drag, drag.visibleOrder, drag.itemId)
    drag.element.style.transform = `translateX(${drag.offsetX}px)`
}

export function completeActionRibbonDrag(
    drag: ActionRibbonDrag,
    event: ActionRibbonPointerEvent,
): boolean {
    if (!drag.isDragging) {
        return false
    }
    if (drag.element.hasPointerCapture(event.pointerId)) {
        drag.element.releasePointerCapture(event.pointerId)
    }
    resetActionRibbonDragElement(drag)
    if (drag.offsetX !== 0 && !prefersReducedMotion()) {
        drag.element.animate(
            [
                { transform: `translateX(${drag.offsetX}px)` },
                { transform: 'none' },
            ],
            {
                duration: ACTION_RIBBON_SETTLE_ANIMATION_MS,
                easing: 'ease-out',
            },
        )
    }
    return true
}
