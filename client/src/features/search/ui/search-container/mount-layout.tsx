import type { DomHost } from '@/features/core/logic/dom-host'
import { useEffect } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { SearchResultsScrollLogic } from './search-results-scroll-logic'
import { observeResize } from '@/features/core/logic/observe-resize'
import { focusElementWithoutScroll } from '@/utils/focus-element-without-scroll'

export function useResultsScroll(
    container: DomHost<HTMLDivElement>,
    fadeBrand: boolean,
    onScrolled?: (scrolled: boolean) => void,
    onOffset?: (top: number) => void,
) {
    const { logic } = useLogic({
        LogicClass: SearchResultsScrollLogic,
        deps: { container, storage: {}, services: {}, api: {} },
        inputs: { fadeBrand, onScrolled, onOffset },
    })

    // Effect: report the current container's last scroll event to the parent.
    useEffect(() => {
        logic.reportCurrentScroll()
        return container.subscribe(logic.reportCurrentScroll)
    }, [container, logic])

    return {
        hasScrolled: (element: HTMLDivElement) => logic.hasScrolled(element),
        handleSearchResultsScroll: logic.handleSearchResultsScroll,
        resetScroll: () => logic.resetScroll(),
    }
}

export function focusSearchOnActivation(
    fixedInput: HTMLInputElement | null,
    editor: { focusWithoutHostScroll(): void } | null,
    input: HTMLInputElement | null,
) {
    if (fixedInput) fixedInput.focus({ preventScroll: true })
    else if (editor) editor.focusWithoutHostScroll()
    else if (input)
        focusElementWithoutScroll(input, { revealWithinContainers: true })
}

export function observeContainerWidth(
    element: HTMLElement,
    report: (width: number, initial: boolean) => void,
) {
    if (typeof ResizeObserver === 'undefined') {
        const timeout = window.setTimeout(() => {
            const width = element.getBoundingClientRect().width
            if (Number.isFinite(width) && width > 0) report(width, true)
        }, 0)
        return () => window.clearTimeout(timeout)
    }
    let initial = true
    return observeResize(element, (entries) => {
        for (const entry of entries) {
            if (entry.contentRect.width > 0) {
                report(entry.contentRect.width, initial)
                initial = false
            }
        }
    })
}
