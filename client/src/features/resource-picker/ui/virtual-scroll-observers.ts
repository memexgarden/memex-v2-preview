import {
    measureElement,
    observeElementOffset,
    type Rect,
    type Virtualizer,
} from '@tanstack/react-virtual'

function isDocumentScrollElement(element: Element): boolean {
    return element === element.ownerDocument.scrollingElement
}
// The page's scrolling element reports the viewport size and scrolls through
// window events. Another scroll element is measured once on attach and then in
// the next frame after it resizes, never inside the observer callback, as in
// the search results list.
export function observeScrollElementRect(
    instance: Virtualizer<Element, HTMLDivElement>,
    callback: (rect: Rect) => void,
): (() => void) | undefined {
    const element = instance.scrollElement
    const view = instance.targetWindow
    if (element == null || view == null) {
        return undefined
    }
    if (isDocumentScrollElement(element)) {
        const handleResize = () =>
            callback({
                width: element.clientWidth,
                height: element.clientHeight,
            })
        handleResize()
        view.addEventListener('resize', handleResize, { passive: true })
        return () => view.removeEventListener('resize', handleResize)
    }
    let frame: number | null = null
    const measure = () => {
        frame = null
        const rect = element.getBoundingClientRect()
        callback({ width: rect.width, height: rect.height })
    }
    const scheduleMeasure = () => {
        if (frame != null) {
            return
        }
        frame = view.requestAnimationFrame(measure)
    }
    measure()
    if (view.ResizeObserver == null) {
        return undefined
    }
    const resizeObserver = new view.ResizeObserver(scheduleMeasure)
    resizeObserver.observe(element)
    return () => {
        resizeObserver.disconnect()
        if (frame != null) {
            view.cancelAnimationFrame(frame)
        }
    }
}
export function observeScrollElementOffset(
    instance: Virtualizer<Element, HTMLDivElement>,
    callback: (offset: number, isScrolling: boolean) => void,
): (() => void) | undefined {
    const element = instance.scrollElement
    const view = instance.targetWindow
    if (element == null || view == null || !isDocumentScrollElement(element)) {
        return observeElementOffset(instance, callback)
    }
    let scrollEndTimer: number | undefined
    const handleScroll = () => {
        callback(element.scrollTop, true)
        view.clearTimeout(scrollEndTimer)
        scrollEndTimer = view.setTimeout(
            () => callback(element.scrollTop, false),
            instance.options.isScrollingResetDelay,
        )
    }
    view.addEventListener('scroll', handleScroll, { passive: true })
    return () => {
        view.removeEventListener('scroll', handleScroll)
        view.clearTimeout(scrollEndTimer)
    }
}
/**
 * Measures a row like the default, but keeps the row's last size while the
 * list is not rendered, for example inside a collapsed section that keeps its
 * content mounted. A hidden row measures 0px, and storing that would let the
 * virtualizer mount every row and shift the scroll position.
 */
export function measureShownRow(
    element: HTMLDivElement,
    entry: ResizeObserverEntry | undefined,
    instance: Virtualizer<Element, HTMLDivElement>,
): number {
    if (element.getClientRects().length === 0) {
        const index = instance.indexFromElement(element)
        const size = instance.measurementsCache[index]?.size
        if (size != null) {
            return size
        }
    }
    return measureElement(element, entry, instance)
}
