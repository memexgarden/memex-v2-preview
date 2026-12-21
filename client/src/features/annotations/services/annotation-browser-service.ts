import type { HighlightElement } from '../highlighter'
import { getCurrentViewerAnnotationIntegration } from '@/utils/viewer-annotation-integration'
import type { AnnotationBrowserServiceInterface } from './types'

// Screen-reader-only copies of page text (e.g. X's `sr-only` tweet heading)
// can be matched before the visible copy renders, leaving an invisible highlight.
const isInsideScreenReaderOnlyElement = (highlight: HighlightElement) => {
    const view = highlight.ownerDocument.defaultView
    if (!view) {
        return false
    }

    for (
        let element = highlight.parentElement;
        element != null && element !== highlight.ownerDocument.body;
        element = element.parentElement
    ) {
        const rect = element.getBoundingClientRect()
        if (rect.width > 1 || rect.height > 1) {
            continue
        }
        const style = view.getComputedStyle(element)
        if (
            style.clipPath !== 'none' ||
            style.clip !== 'auto' ||
            style.overflow === 'hidden'
        ) {
            return true
        }
    }

    return false
}

export class AnnotationBrowserService implements AnnotationBrowserServiceInterface {
    getPageUrl(): string | null {
        return typeof document === 'undefined' ? null : window.location.href
    }

    hasViewerIntegration(): boolean {
        return getCurrentViewerAnnotationIntegration() != null
    }

    canObservePageChanges(): boolean {
        return (
            typeof document !== 'undefined' &&
            typeof MutationObserver !== 'undefined'
        )
    }

    createPageMutationObserver(onChange: () => void) {
        const observer = new MutationObserver(onChange)
        return {
            observe: () =>
                observer.observe(document.documentElement, {
                    childList: true,
                    subtree: true,
                    characterData: true,
                }),
            disconnect: () => observer.disconnect(),
        }
    }

    isHighlightVisiblyAnchored(highlight: HighlightElement): boolean {
        return (
            highlight.isConnected && !isInsideScreenReaderOnlyElement(highlight)
        )
    }

    openInNewTab(url: string): void {
        window.open(url, '_blank')
    }

    createLiveHighlightReferenceRange(highlights: HighlightElement[]): Range {
        const getLiveRects = () =>
            highlights
                .map((highlight) => highlight.getBoundingClientRect())
                .filter((rect) => rect.width > 0 || rect.height > 0)
        const getLiveBoundingRect = () => {
            const rects = getLiveRects()
            if (rects.length === 0) {
                return highlights[0].getBoundingClientRect()
            }

            const left = Math.min(...rects.map((rect) => rect.left))
            const top = Math.min(...rects.map((rect) => rect.top))
            const right = Math.max(...rects.map((rect) => rect.right))
            const bottom = Math.max(...rects.map((rect) => rect.bottom))

            return DOMRect.fromRect({
                x: left,
                y: top,
                width: right - left,
                height: bottom - top,
            })
        }
        const getLiveClientRects = (): DOMRectList => {
            const rects = getLiveRects()

            return {
                ...rects,
                length: rects.length,
                item: (index: number) => rects[index] ?? null,
                [Symbol.iterator]: () => rects[Symbol.iterator](),
            }
        }
        const range = document.createRange()
        range.selectNodeContents(highlights[0])
        range.getBoundingClientRect = getLiveBoundingRect
        range.getClientRects = getLiveClientRects

        return range
    }
}
