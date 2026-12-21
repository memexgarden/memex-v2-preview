export type ShrinkMeasurementResult = {
    isShrinkable: boolean
    shrunkTextHeight: number | null
    naturalCardHeight?: number | null
}

export const resultCardShrinkMeasurementCache = new Map<
    string,
    ShrinkMeasurementResult
>()

const RESULT_CARD_SHRINK_MEASUREMENT_CACHE_LIMIT = 1000

export const setResultCardShrinkMeasurementCacheEntry = (
    measurementKey: string,
    result: ShrinkMeasurementResult,
) => {
    resultCardShrinkMeasurementCache.delete(measurementKey)
    resultCardShrinkMeasurementCache.set(measurementKey, result)

    if (
        resultCardShrinkMeasurementCache.size >
        RESULT_CARD_SHRINK_MEASUREMENT_CACHE_LIMIT
    ) {
        const oldestKey = resultCardShrinkMeasurementCache.keys().next().value
        if (oldestKey != null) {
            resultCardShrinkMeasurementCache.delete(oldestKey)
        }
    }
}

type ResultCardScrollPosition = {
    entityId: string
    scrollContainer: HTMLElement | null
    topOffsetPx: number
}

const COLLAPSED_CARD_SCROLL_TOP_OFFSET_PX = 100

let lastExpandedCardScrollPosition: ResultCardScrollPosition | null = null

export const getElementContentHeight = (element: HTMLElement): number => {
    const measuredHeight = Math.max(
        element.scrollHeight,
        element.offsetHeight,
        element.getBoundingClientRect().height,
    )

    return Number.isFinite(measuredHeight) ? measuredHeight : 0
}

export const getRenderedElementHeight = (element: HTMLElement): number => {
    const measuredHeight = element.getBoundingClientRect().height

    return Number.isFinite(measuredHeight) ? measuredHeight : 0
}

export const withUnclampedResultCardMeasurement = <T>(
    cardElement: HTMLElement | null,
    measure: () => T,
): T => {
    if (cardElement == null) {
        return measure()
    }

    cardElement.dataset.resultCardMeasuringShrink = 'true'
    try {
        return measure()
    } finally {
        delete cardElement.dataset.resultCardMeasuringShrink
    }
}

export const getNaturalCardHeight = (
    cardElement: HTMLElement | null,
): number | null => {
    if (cardElement == null) {
        return null
    }

    const previousHeight = cardElement.style.height
    const previousMinHeight = cardElement.style.minHeight
    const previousMeasuringState = cardElement.dataset.resultCardMeasuringShrink
    cardElement.style.height = 'auto'
    cardElement.style.minHeight = '0px'
    cardElement.dataset.resultCardMeasuringShrink = 'true'

    try {
        const height = getElementContentHeight(cardElement)
        return height > 0 ? height : null
    } finally {
        cardElement.style.height = previousHeight
        cardElement.style.minHeight = previousMinHeight
        if (previousMeasuringState == null) {
            delete cardElement.dataset.resultCardMeasuringShrink
        } else {
            cardElement.dataset.resultCardMeasuringShrink =
                previousMeasuringState
        }
    }
}

const isScrollableElement = (element: HTMLElement): boolean => {
    const style = window.getComputedStyle(element)
    const overflowY = style.overflowY

    return (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        element.scrollHeight > element.clientHeight
    )
}

const getNearestScrollContainer = (
    element: HTMLElement,
): HTMLElement | null => {
    let currentElement = element.parentElement

    while (currentElement != null) {
        if (isScrollableElement(currentElement)) {
            return currentElement
        }

        currentElement = currentElement.parentElement
    }

    return null
}

const getElementTopOffsetInScrollView = (
    element: HTMLElement,
    scrollContainer: HTMLElement | null,
): number => {
    const elementRect = element.getBoundingClientRect()

    if (scrollContainer != null) {
        const containerRect = scrollContainer.getBoundingClientRect()
        return elementRect.top - containerRect.top
    }

    return elementRect.top
}

export const saveResultCardScrollPosition = (
    entityId: string,
    element: HTMLElement,
) => {
    const scrollContainer = getNearestScrollContainer(element)

    lastExpandedCardScrollPosition = {
        entityId,
        scrollContainer,
        topOffsetPx: getElementTopOffsetInScrollView(element, scrollContainer),
    }
}

const scrollElementToTopOffset = (
    element: HTMLElement,
    topOffsetPx: number,
    scrollContainer: HTMLElement | null,
) => {
    const currentTopOffset = getElementTopOffsetInScrollView(
        element,
        scrollContainer,
    )

    if (scrollContainer != null) {
        scrollContainer.scrollTop += currentTopOffset - topOffsetPx
        return
    }

    window.scrollBy({
        top: currentTopOffset - topOffsetPx,
        behavior: 'auto',
    })
}

export const scrollElementToStoredOrFallbackTopOffset = (
    entityId: string,
    element: HTMLElement,
) => {
    const scrollContainer = getNearestScrollContainer(element)
    const storedPosition =
        lastExpandedCardScrollPosition?.entityId === entityId
            ? lastExpandedCardScrollPosition
            : null

    if (
        storedPosition != null &&
        storedPosition.scrollContainer === scrollContainer
    ) {
        scrollElementToTopOffset(
            element,
            storedPosition.topOffsetPx,
            scrollContainer,
        )
        return
    }

    scrollElementToTopOffset(
        element,
        COLLAPSED_CARD_SCROLL_TOP_OFFSET_PX,
        scrollContainer,
    )
}

export const shouldReduceMotion = (): boolean =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

export const getNestedFixedCollapsedOverflowHeight = (
    containerElement: HTMLElement,
): number =>
    Array.from(
        containerElement.querySelectorAll<HTMLElement>(
            '[data-result-card-fixed-collapsed-height]',
        ),
    ).reduce((overflowHeight, element) => {
        const collapsedHeight = Number(
            element.dataset.resultCardFixedCollapsedHeight,
        )
        if (!Number.isFinite(collapsedHeight)) {
            return overflowHeight
        }

        return (
            overflowHeight +
            Math.max(0, getElementContentHeight(element) - collapsedHeight)
        )
    }, 0)
