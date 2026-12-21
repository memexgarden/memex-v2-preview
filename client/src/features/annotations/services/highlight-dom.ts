import {
    Highlighter,
    type HighlightElement,
} from '@/features/annotations/highlighter'
import type { UIServicesDeps } from '@/services/content-script/types'
import type { CryptoServiceInterface } from '@app/common/services/crypto'
import { getCurrentViewerAnnotationIntegration } from '@/utils/viewer-annotation-integration'
import {
    hslToRgb,
    parseRgb,
    rgbToHsl,
    getTextColorForBackground,
} from '../utils/color-utils'

import { getHighlightRadius } from './highlight-radius'
import type { AnnotationRenderer } from './renderer'

function getSelectionFocusColor(): string {
    return getComputedStyle(document.documentElement)
        .getPropertyValue('--primary')
        .trim()
}
const IMAGE_SELECTOR_HIGHLIGHT_BORDER_WIDTH_PX = 2
const IMAGE_SELECTOR_HIGHLIGHT_FILL_ALPHA = 0.24

function getColorWithAlpha(colorValue: string, alpha: number): string {
    const rgb = parseRgb(colorValue)
    if (!rgb) {
        return colorValue
    }

    return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`
}

function getFocusedTextHighlightColor(colorValue?: string): string {
    if (!colorValue) {
        return getSelectionFocusColor()
    }

    const rgb = parseRgb(colorValue)
    if (!rgb) {
        return colorValue
    }

    const [h, s, l] = rgbToHsl(rgb.r, rgb.g, rgb.b)
    const focusedSaturation = Math.min(100, s + 18)
    const focusedLightness = Math.max(0, l - 8)
    const [r, g, b] = hslToRgb(h, focusedSaturation, focusedLightness)
    return `rgb(${r}, ${g}, ${b})`
}

function getTargetElement(target: EventTarget | null): Element | null {
    if (!target || !('nodeType' in target)) {
        return null
    }

    const node = target as Node
    if (node.nodeType === 1) {
        return node as Element
    }
    if (node.nodeType === 3) {
        return node.parentElement
    }
    return null
}

function isLinkClickTarget(target: EventTarget | null): boolean {
    const targetElement = getTargetElement(target)
    const link = targetElement?.closest('a[href]')
    return link?.getAttribute('href') != null
}

/**
 * The in-page highlight toolbar (`id="memex-tooltip"`) and its colour menu,
 * which is portalled outside it, act on the selected highlight. Both render
 * in the in-page UI's open shadow root, so only the composed path shows them.
 */
function isHighlightToolbarClick(event: Event): boolean {
    return event
        .composedPath()
        .some(
            (node) =>
                'getAttribute' in node &&
                ((node as Element).id === 'memex-tooltip' ||
                    (node as Element).getAttribute('data-overlay-id') ===
                        'highlight-color-picker'),
        )
}

function isAnchorElement(
    element: Element | null,
): element is HTMLAnchorElement {
    return (
        element?.tagName.toLowerCase() === 'a' &&
        element.getAttribute('href') != null
    )
}

export class HighlightDom {
    readonly highlighter: Highlighter
    private highlightPostClickHandlers = new WeakMap<
        HighlightElement,
        () => void
    >()
    private isHighlightClickDelegationInstalled = false
    private clearFocusedHighlightSelectionOnClick: (() => void) | null = null
    private clearFocusedHighlightSelectionTimeout: number | null = null
    unmountBubbleList?: AnnotationRenderer['unmountBubbleList']

    constructor(
        readonly deps: Pick<UIServicesDeps, 'document'>,
        cryptoService: CryptoServiceInterface,
    ) {
        const bodyEl = this.deps.document.body
        if (!bodyEl) {
            throw new Error(
                'Document body not available for highlighter initialization',
            )
        }
        this.highlighter = new Highlighter(bodyEl, cryptoService)
    }

    private resolveViewerAnnotationIntegration() {
        return getCurrentViewerAnnotationIntegration()
    }

    renderHighlightRange(
        selectorId: string,
        colorValue: string,
        range: Range,
        options: {
            onPostClick?: () => void
        } = {},
    ): HighlightElement[] {
        const highlights = this.highlighter.highlightRange(range)
        this.styleHighlights(highlights, selectorId, colorValue)
        this.bindHighlightClickHandlers(highlights, options.onPostClick)
        return highlights
    }

    styleHighlights(
        highlights: HighlightElement[],
        contentId: string,
        colorValue: string,
    ) {
        highlights.forEach((h) => {
            h.setAttribute('data-content-id', contentId)
            this.applyColorToHighlight(h, colorValue)
        })
    }
    bindHighlightClickHandlers(
        highlights: HighlightElement[],
        onPostClick?: () => void,
    ) {
        for (const highlight of highlights) {
            if (onPostClick) {
                this.highlightPostClickHandlers.set(highlight, onPostClick)
            } else {
                this.highlightPostClickHandlers.delete(highlight)
            }
        }
        if (this.isHighlightClickDelegationInstalled) {
            return
        }

        const ownerDocument = this.deps.document
        const ownerWindow = ownerDocument.defaultView
        const resolveHighlight = (
            event: MouseEvent,
        ): HighlightElement | null => {
            const target = event.target
            if (!ownerWindow || !(target instanceof ownerWindow.Element)) {
                return null
            }
            const highlight = target.closest('memex-highlight[data-content-id]')
            return highlight instanceof ownerWindow.HTMLElement &&
                highlight.ownerDocument === ownerDocument
                ? (highlight as HighlightElement)
                : null
        }
        ownerDocument.addEventListener(
            'click',
            (event) => {
                if (
                    getTargetElement(event.target)?.closest(
                        '[data-memex-highlight-user-bubble-root]',
                    )
                ) {
                    return
                }
                const highlight = resolveHighlight(event)
                if (!highlight) {
                    return
                }
                if (highlight.dataset.memexSuppressNextClick === 'true') {
                    delete highlight.dataset.memexSuppressNextClick
                    event.preventDefault()
                    event.stopPropagation()
                    return
                }
                if (isLinkClickTarget(event.target)) {
                    return
                }
                event.preventDefault()
                event.stopPropagation()
                this.highlightPostClickHandlers.get(highlight)?.()
            },
            { capture: true },
        )
        ownerDocument.addEventListener('mousedown', (event) => {
            if (resolveHighlight(event)) {
                event.stopPropagation()
            }
        })
        this.isHighlightClickDelegationInstalled = true
    }

    removeHighlights(highlights: HighlightElement[]) {
        for (const highlight of highlights) {
            this.highlightPostClickHandlers.delete(highlight)
            highlight
                .querySelectorAll('.memex-highlight-user-bubbles')
                .forEach((bubbleList) => {
                    if (bubbleList instanceof HTMLElement) {
                        this.unmountBubbleList?.(bubbleList)
                    }
                    bubbleList.remove()
                })
        }
        this.highlighter.removeHighlights(highlights)
    }

    private clearFocusedHighlightSelectionOnNextClick(
        highlights: HighlightElement[],
    ): void {
        this.clearFocusedHighlightSelectionOnClick?.()
        this.clearFocusedHighlightSelectionOnClick = null
        if (this.clearFocusedHighlightSelectionTimeout != null) {
            window.clearTimeout(this.clearFocusedHighlightSelectionTimeout)
            this.clearFocusedHighlightSelectionTimeout = null
        }

        this.clearFocusedHighlightSelectionTimeout = window.setTimeout(() => {
            this.clearFocusedHighlightSelectionTimeout = null
            const ownerDocument = highlights[0]?.ownerDocument ?? document
            const clearSelection = (event: MouseEvent) => {
                if (isHighlightToolbarClick(event)) {
                    return
                }
                ownerDocument.removeEventListener('click', clearSelection, {
                    capture: true,
                })
                this.setHighlightFocus(highlights, false)
                this.clearFocusedHighlightSelectionOnClick = null
            }

            ownerDocument.addEventListener('click', clearSelection, {
                capture: true,
            })
            this.clearFocusedHighlightSelectionOnClick = () => {
                ownerDocument.removeEventListener('click', clearSelection, {
                    capture: true,
                })
            }
        }, 0)
    }

    private applyFocusedTextHighlightStyles(
        highlights: HighlightElement[],
        focus: boolean,
        colorValue?: string,
    ): void {
        const focusedHighlightColor = getFocusedTextHighlightColor(colorValue)
        const focusedTextColor = getTextColorForBackground(
            focusedHighlightColor,
        )

        highlights.forEach((highlight) => {
            if (highlight.svgHighlight) {
                const focusedId =
                    highlight.svgHighlight.getAttribute('data-focused-id')
                const focusedSvgHighlight = focusedId
                    ? highlight.svgHighlight.parentElement?.querySelector(
                          `[data-focused-id="${focusedId}"][data-is-focused]`,
                      )
                    : null

                if (focus && focusedSvgHighlight instanceof SVGElement) {
                    focusedSvgHighlight.style.fill = focusedHighlightColor
                    focusedSvgHighlight.style.stroke = focusedHighlightColor
                    focusedSvgHighlight.style.strokeWidth = '1px'
                }
                return
            }

            if (focus) {
                if (highlight.dataset.memexPreFocusBackgroundColor == null) {
                    highlight.dataset.memexPreFocusBackgroundColor =
                        highlight.style.backgroundColor
                    highlight.dataset.memexPreFocusColor = highlight.style.color
                }

                highlight.style.backgroundColor = focusedHighlightColor
                highlight.style.color = focusedTextColor
                this.preserveHighlightedLinkStyles(highlight, focusedTextColor)
            } else {
                if (highlight.dataset.memexPreFocusBackgroundColor == null) {
                    return
                }

                highlight.style.backgroundColor =
                    highlight.dataset.memexPreFocusBackgroundColor ?? ''
                highlight.style.color =
                    highlight.dataset.memexPreFocusColor ?? ''
                delete highlight.dataset.memexPreFocusBackgroundColor
                delete highlight.dataset.memexPreFocusColor
            }
        })
    }

    setHighlightFocus(
        highlights: HighlightElement[],
        focus: boolean,
        colorValue?: string,
    ) {
        this.highlighter.setHighlightsFocused(highlights, focus)

        const drawingHighlights = highlights.filter((highlight) =>
            highlight.classList.contains('memex-drawing-highlight'),
        )
        if (drawingHighlights.length > 0) {
            drawingHighlights.forEach((highlight) => {
                if (focus) {
                    highlight.style.boxSizing = 'border-box'
                    highlight.style.outline = `2px solid ${
                        colorValue ?? getSelectionFocusColor()
                    }`
                    highlight.style.borderRadius = getHighlightRadius()
                } else {
                    highlight.style.outline = ''
                    highlight.style.borderRadius = ''
                }
            })
            return
        }

        const imageHighlights = highlights.filter((highlight) =>
            highlight.classList.contains('memex-image-highlight'),
        )
        if (imageHighlights.length > 0) {
            imageHighlights.forEach((highlight) => {
                if (focus) {
                    highlight.style.outline = `2px solid ${
                        colorValue ?? getSelectionFocusColor()
                    }`
                    highlight.style.borderRadius = getHighlightRadius()
                } else {
                    highlight.style.outline = ''
                    highlight.style.borderRadius = getHighlightRadius()
                }
            })
            return
        }

        this.applyFocusedTextHighlightStyles(highlights, focus, colorValue)
    }

    selectHighlight(
        highlights: HighlightElement[],
        colorValue?: string,
    ): DOMRect | null {
        this.setHighlightFocus(highlights, true, colorValue)
        this.clearFocusedHighlightSelectionOnNextClick(highlights)
        return highlights[0].getBoundingClientRect()
    }

    scrollToHighlights(highlights: HighlightElement[]): void {
        // A fuzzy-anchored range can start in text that has no layout box (a
        // <style> element or hidden link); scrolling to that does nothing.
        const target = highlights.find(
            (highlight) => highlight.getClientRects().length > 0,
        )
        if (!target) {
            return
        }

        target.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
        })
    }

    refreshHighlightColor(highlights: HighlightElement[], colorValue: string) {
        highlights.forEach((highlight) => {
            const isFocused =
                highlight.dataset.memexPreFocusBackgroundColor != null
            if (isFocused) {
                highlight.dataset.memexPreFocusBackgroundColor = colorValue
                highlight.dataset.memexPreFocusColor =
                    getTextColorForBackground(colorValue)
            }

            this.applyColorToHighlight(highlight, colorValue)
            // The stronger fill is the only cue that a highlight is selected.
            // A PDF highlight keeps its selected fill on a focused clone.
            if (isFocused || highlight.svgHighlight) {
                this.applyFocusedTextHighlightStyles(
                    [highlight],
                    true,
                    colorValue,
                )
            }
        })
    }

    private getPreservedLinkColor(
        link: HTMLAnchorElement,
        fallbackTextColor: string,
    ): string {
        const computedColor =
            link.ownerDocument.defaultView?.getComputedStyle(link).color
        return link.style.color || computedColor || fallbackTextColor
    }

    private getPreservedLinkTextDecoration(
        link: HTMLAnchorElement,
    ): string | null {
        const computedStyle =
            link.ownerDocument.defaultView?.getComputedStyle(link)
        const textDecoration =
            link.style.textDecoration || computedStyle?.textDecoration || ''
        const textDecorationLine =
            link.style.textDecorationLine ||
            computedStyle?.textDecorationLine ||
            ''

        if (
            textDecoration.trim() &&
            textDecoration !== 'none' &&
            textDecorationLine !== 'none'
        ) {
            return textDecoration
        }

        return null
    }

    private applyLinkTextStyle(params: {
        link: HTMLAnchorElement
        target: HTMLElement
        fallbackTextColor: string
    }): void {
        const textDecoration = this.getPreservedLinkTextDecoration(params.link)
        params.target.style.setProperty(
            'color',
            this.getPreservedLinkColor(params.link, params.fallbackTextColor),
            'important',
        )
        if (textDecoration) {
            params.target.style.setProperty(
                'text-decoration',
                textDecoration,
                'important',
            )
        }
        params.target.setAttribute('data-link-style-preserved', 'true')
    }

    private preserveHighlightedLinkStyles(
        highlight: HighlightElement,
        fallbackTextColor: string,
    ): void {
        const ancestorLink = highlight.parentElement?.closest('a[href]') ?? null
        if (isAnchorElement(ancestorLink)) {
            this.applyLinkTextStyle({
                link: ancestorLink,
                target: highlight,
                fallbackTextColor,
            })
        }

        highlight.querySelectorAll('a[href]').forEach((link) => {
            if (!isAnchorElement(link)) {
                return
            }
            this.applyLinkTextStyle({
                link,
                target: link,
                fallbackTextColor,
            })
        })
    }

    applyColorToHighlight(highlight: HighlightElement, colorValue: string) {
        const textColor = getTextColorForBackground(colorValue)
        if (highlight.classList.contains('memex-drawing-highlight')) {
            highlight
                .querySelectorAll('path')
                .forEach((path) => path.setAttribute('stroke', colorValue))
        } else if (highlight.svgHighlight) {
            highlight.svgHighlight.style.fill = colorValue
        } else if (highlight.classList.contains('memex-image-highlight')) {
            highlight.style.setProperty(
                'border',
                `${IMAGE_SELECTOR_HIGHLIGHT_BORDER_WIDTH_PX}px solid ${colorValue}`,
                'important',
            )
            highlight.style.setProperty(
                'background-color',
                getColorWithAlpha(
                    colorValue,
                    IMAGE_SELECTOR_HIGHLIGHT_FILL_ALPHA,
                ),
                'important',
            )
        } else if (highlight.classList.contains('hypothesis-shape-highlight')) {
            highlight.style.setProperty(
                'border',
                `3px solid ${colorValue}`,
                'important',
            )
            highlight.style.setProperty(
                'background-color',
                'transparent',
                'important',
            )
        } else {
            highlight.style.setProperty(
                'background-color',
                colorValue,
                'important',
            )
            highlight.style.setProperty('color', textColor, 'important')
            this.preserveHighlightedLinkStyles(highlight, textColor)
        }
    }

    findHighlightsByContentId(
        contentId: string,
        searchRoot?: ParentNode,
    ): HighlightElement[] {
        const viewerIntegration = this.resolveViewerAnnotationIntegration()
        const root =
            searchRoot ??
            viewerIntegration?.resolveRoot?.({
                defaultRoot: this.highlighter.root,
            }) ??
            this.highlighter.root

        return Array.from(
            root.querySelectorAll(
                `memex-highlight[data-content-id="${contentId}"]`,
            ),
        ) as HighlightElement[]
    }
}
