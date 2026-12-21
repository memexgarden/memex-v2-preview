type ScrollRect = {
    left: number
    right: number
    top: number
    bottom: number
}

type ScrollPosition = {
    element: HTMLElement
    top: number
    left: number
}

type StoredScrollPositions = {
    elements: ScrollPosition[]
    windowX: number
    windowY: number
}

const FOCUS_REVEAL_MARGIN_PX = 8

let preventScrollSupported: FocusOptions | false | null = null

const getParentNode = (node: Node | null): Node | null => {
    if (!node) {
        return null
    }

    const parent = (node as HTMLSlotElement).assignedSlot ?? node.parentNode
    return parent?.nodeType === Node.DOCUMENT_FRAGMENT_NODE
        ? (parent as ShadowRoot).host
        : parent
}

const getClientRect = (node: HTMLElement): ScrollRect => {
    const rect = node.getBoundingClientRect()
    const scaleX = rect.width / node.offsetWidth || 1
    const scaleY = rect.height / node.offsetHeight || 1

    return {
        left: rect.left,
        right: rect.left + node.clientWidth * scaleX,
        top: rect.top,
        bottom: rect.top + node.clientHeight * scaleY,
    }
}

const captureScrollPositions = (
    element: HTMLElement,
): StoredScrollPositions => {
    const elements: ScrollPosition[] = []

    for (
        let current: Node | null = element;
        current;
        current = getParentNode(current)
    ) {
        if (current.nodeType !== Node.ELEMENT_NODE) {
            continue
        }

        const currentElement = current as HTMLElement
        elements.push({
            element: currentElement,
            top: currentElement.scrollTop,
            left: currentElement.scrollLeft,
        })
    }

    return {
        elements,
        windowX: element.ownerDocument.defaultView?.scrollX ?? 0,
        windowY: element.ownerDocument.defaultView?.scrollY ?? 0,
    }
}

const restoreScrollPositions = (
    positions: StoredScrollPositions,
    win: Window | null | undefined,
) => {
    for (const { element, top, left } of positions.elements) {
        element.scrollTop = top
        element.scrollLeft = left
    }

    if (
        win &&
        (win.scrollX !== positions.windowX || win.scrollY !== positions.windowY)
    ) {
        win.scrollTo(positions.windowX, positions.windowY)
    }
}

export const scrollElementIntoLocalContainers = (
    element: HTMLElement | null,
) => {
    if (!element) {
        return
    }

    const rect = element.getBoundingClientRect()
    let currentRect: ScrollRect = {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
    }
    const doc = element.ownerDocument

    for (let parent = getParentNode(element); parent; ) {
        if (parent.nodeType !== Node.ELEMENT_NODE) {
            parent = getParentNode(parent)
            continue
        }

        const parentElement = parent as HTMLElement
        if (
            parentElement === doc.body ||
            parentElement === doc.documentElement
        ) {
            break
        }

        const bounding = getClientRect(parentElement)
        let moveX = 0
        let moveY = 0

        if (currentRect.top < bounding.top + FOCUS_REVEAL_MARGIN_PX) {
            moveY = currentRect.top - (bounding.top + FOCUS_REVEAL_MARGIN_PX)
        } else if (
            currentRect.bottom >
            bounding.bottom - FOCUS_REVEAL_MARGIN_PX
        ) {
            moveY =
                currentRect.bottom - (bounding.bottom - FOCUS_REVEAL_MARGIN_PX)
        }

        if (currentRect.left < bounding.left + FOCUS_REVEAL_MARGIN_PX) {
            moveX = currentRect.left - (bounding.left + FOCUS_REVEAL_MARGIN_PX)
        } else if (
            currentRect.right >
            bounding.right - FOCUS_REVEAL_MARGIN_PX
        ) {
            moveX =
                currentRect.right - (bounding.right - FOCUS_REVEAL_MARGIN_PX)
        }

        if (moveX || moveY) {
            const startX = parentElement.scrollLeft
            const startY = parentElement.scrollTop

            if (moveY) {
                parentElement.scrollTop += moveY
            }
            if (moveX) {
                parentElement.scrollLeft += moveX
            }

            const deltaX = parentElement.scrollLeft - startX
            const deltaY = parentElement.scrollTop - startY

            currentRect = {
                left: currentRect.left - deltaX,
                right: currentRect.right - deltaX,
                top: currentRect.top - deltaY,
                bottom: currentRect.bottom - deltaY,
            }
        }

        const position = getComputedStyle(parentElement).position
        if (/^(fixed|sticky)$/.test(position)) {
            break
        }

        parent =
            position === 'absolute'
                ? parentElement.offsetParent
                : getParentNode(parentElement)
    }
}

export const focusElementWithoutScroll = (
    element: HTMLElement | null,
    options: { revealWithinContainers?: boolean } = {},
) => {
    if (!element) {
        return
    }

    if (preventScrollSupported) {
        element.focus(preventScrollSupported)
    } else {
        const storedScrollPositions = captureScrollPositions(element)

        if (preventScrollSupported === null) {
            try {
                element.focus({
                    get preventScroll() {
                        preventScrollSupported = { preventScroll: true }
                        return true
                    },
                })
            } catch {
                preventScrollSupported = false
                element.focus()
            }
        } else {
            element.focus()
        }

        if (!preventScrollSupported) {
            preventScrollSupported = false
            restoreScrollPositions(
                storedScrollPositions,
                element.ownerDocument.defaultView,
            )
        }
    }

    if (options.revealWithinContainers) {
        scrollElementIntoLocalContainers(element)
    }
}
