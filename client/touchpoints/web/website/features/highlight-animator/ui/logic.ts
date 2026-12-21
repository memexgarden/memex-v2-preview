import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type {
    HighlightAnimatorExportFormat,
    HighlightAnimatorStyle,
} from './export'
import type { HighlightProxyServiceInterface } from '../services/highlight-proxy'
import { LatestRequest } from '@/features/cancellation/latest-request'
import {
    clamp,
    clampFrame,
    clampPageFrameSize,
    createFrameId,
    getFrameExportSize,
    getInitialUrl,
    getMobilePageFrameSize,
    getSliderValueFromSpeedDuration,
    getSpeedDurationFromSliderValue,
    normalizeHexColor,
    normalizeWebsiteUrl,
} from './animator-utils'
import {
    buildProxyFrameUrl,
    buildProxyHtmlFetchUrl,
    buildProxyResourceFetchUrl,
    buildFrameSrcDoc,
    resolveExportResourceUrl,
    XLINK_NAMESPACE,
} from './frame-proxy'
export type FrameRect = {
    x: number
    y: number
    width: number
    height: number
}
export type PageFrameSize = {
    width: number
    height: number
}
export type DragMode = 'move' | 'resize'
export type AnimationStyleConfig = {
    id: HighlightAnimatorStyle
    label: string
}
export type MarkupLayerMode = 'behind-text' | 'in-front'
export type MarkupLayerModeConfig = {
    id: MarkupLayerMode
    label: string
}
export type ExportOption = {
    id: HighlightAnimatorExportFormat
    label: string
    isSupported: boolean
}
const DEFAULT_FRAME: FrameRect = {
    x: 15,
    y: 14,
    width: 64,
    height: 52,
}
const DEFAULT_PAGE_FRAME_SIZE: PageFrameSize = {
    width: 100,
    height: 100,
}
const DEFAULT_COLOR = '#f7d84a'
const DEFAULT_TEXT_COLOR = '#111827'
const DEFAULT_SPEED_DURATION_MS = 2500
const DEFAULT_FPS = 30
const LIVE_PREVIEW_OVERLAY_ID = 'memex-highlight-animator-live-preview'
const LIVE_PREVIEW_STYLE_ID = 'memex-highlight-animator-live-preview-style'
const LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME = 'memex-highlight-animator-text-preview'
const livePreviewDomRestores = new WeakMap<Document, () => void>()
export const ANIMATION_STYLES: AnimationStyleConfig[] = [
    {
        id: 'chalk-underline',
        label: 'Chalk underline',
    },
    {
        id: 'cursor-select',
        label: 'Cursor select',
    },
    {
        id: 'text-marker',
        label: 'Text marker',
    },
    {
        id: 'wiggly-marker',
        label: 'Wiggly marker',
    },
]
export const MARKUP_LAYER_MODES: MarkupLayerModeConfig[] = [
    {
        id: 'behind-text',
        label: 'Behind text',
    },
    {
        id: 'in-front',
        label: 'In front',
    },
]
type DragState = {
    mode: DragMode
    pointerId: number
    startClientX: number
    startClientY: number
    startFrame: FrameRect
}
type PageFrameDragState = {
    pointerId: number
    startClientX: number
    startClientY: number
    startSize: PageFrameSize
}
type VideoSupport = Record<'webm' | 'mp4', boolean>
type HighlightAnimatorFrameCapture = {
    dataUrl: string
    width: number
    height: number
    text: string
    rects: Array<{
        x: number
        y: number
        width: number
        height: number
    }>
}
type HighlightAnimatorSelection = Pick<
    HighlightAnimatorFrameCapture,
    'text' | 'rects'
> & {
    range?: Range
    textSegments?: Array<{
        endOffset: number
        path: number[]
        startOffset: number
    }>
}
type HighlightRegistry = {
    set: (name: string, highlight: object) => void
    delete: (name: string) => void
}
type CssWithHighlights = {
    highlights?: HighlightRegistry
}
type HighlightConstructor = new (...ranges: Range[]) => object
type WindowWithCustomHighlights = Window & {
    CSS?: CssWithHighlights
    Highlight?: HighlightConstructor
}
type PointerDragEvent = {
    pointerId: number
    clientX: number
    clientY: number
    preventDefault: () => void
    currentTarget: { setPointerCapture: (pointerId: number) => void }
}
function getFrameCropRect(params: {
    frame: FrameRect
    iframe: HTMLIFrameElement
    surface: HTMLElement
}): {
    x: number
    y: number
    width: number
    height: number
} {
    const surfaceRect = params.surface.getBoundingClientRect()
    const iframeRect = params.iframe.getBoundingClientRect()
    const x = (surfaceRect.width * params.frame.x) / 100
    const y = (surfaceRect.height * params.frame.y) / 100
    const width = (surfaceRect.width * params.frame.width) / 100
    const height = (surfaceRect.height * params.frame.height) / 100
    return {
        x: surfaceRect.left + x - iframeRect.left,
        y: surfaceRect.top + y - iframeRect.top,
        width,
        height,
    }
}
function getDocumentSelection(frameWindow: Window): HighlightAnimatorSelection {
    const selection = frameWindow.getSelection()
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        return {
            text: '',
            rects: [],
        }
    }
    const range = selection.getRangeAt(0)
    const text = range.toString().replace(/\s+/g, ' ').trim()
    const rects = Array.from(range.getClientRects())
        .filter((rect) => rect.width > 0 && rect.height > 0)
        .map((rect) => ({
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
        }))
    const textSegments = createSyntheticTextSegments(range)
    return {
        text,
        rects,
        range: range.cloneRange(),
        textSegments,
    }
}
function cloneHighlightAnimatorSelection(
    selection: HighlightAnimatorSelection,
): HighlightAnimatorSelection {
    return {
        text: selection.text,
        rects: selection.rects.map((rect) => ({
            ...rect,
        })),
        range: selection.range?.cloneRange(),
        textSegments: selection.textSegments?.map((segment) => ({
            endOffset: segment.endOffset,
            path: [...segment.path],
            startOffset: segment.startOffset,
        })),
    }
}
function getNodePath(root: Node, node: Node): number[] | null {
    const path: number[] = []
    let current: Node | null = node
    while (current && current !== root) {
        const parent: Node | null = current.parentNode
        if (!parent) {
            return null
        }
        path.unshift(Array.prototype.indexOf.call(parent.childNodes, current))
        current = parent
    }
    return current === root ? path : null
}
function getNodeByPath(root: Node, path: number[]): Node | null {
    let current: Node | null = root
    for (const index of path) {
        current = current?.childNodes[index] ?? null
        if (!current) {
            return null
        }
    }
    return current
}
function createSyntheticTextSegments(
    range: Range,
): HighlightAnimatorSelection['textSegments'] {
    const ownerDocument = range.commonAncestorContainer.ownerDocument
    const root = ownerDocument?.documentElement
    if (!root) {
        return undefined
    }
    const segments = collectRangeTextSegments(range)
    return segments
        .map((segment) => {
            const path = getNodePath(root, segment.node)
            return path
                ? {
                      endOffset: segment.endOffset,
                      path,
                      startOffset: segment.startOffset,
                  }
                : null
        })
        .filter(
            (
                segment,
            ): segment is {
                endOffset: number
                path: number[]
                startOffset: number
            } => segment != null,
        )
}
function recreateSelectionFromSynthetic(
    frameDocument: Document,
    selection: HighlightAnimatorSelection,
): HighlightAnimatorSelection | null {
    const root = frameDocument.documentElement
    if (!selection.textSegments?.length || !root) {
        return null
    }
    const resolvedSegments = selection.textSegments
        .map((segment) => {
            const node = getNodeByPath(root, segment.path)
            return node?.nodeType === Node.TEXT_NODE
                ? {
                      ...segment,
                      node: node as Text,
                  }
                : null
        })
        .filter(
            (
                segment,
            ): segment is {
                endOffset: number
                node: Text
                path: number[]
                startOffset: number
            } => segment != null,
        )
    if (resolvedSegments.length === 0) {
        return null
    }
    const firstSegment = resolvedSegments[0]
    const lastSegment = resolvedSegments[resolvedSegments.length - 1]
    const range = frameDocument.createRange()
    range.setStart(
        firstSegment.node,
        Math.min(firstSegment.startOffset, firstSegment.node.length),
    )
    range.setEnd(
        lastSegment.node,
        Math.min(lastSegment.endOffset, lastSegment.node.length),
    )
    const rects = Array.from(range.getClientRects())
        .filter((rect) => rect.width > 0 && rect.height > 0)
        .map((rect) => ({
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
        }))
    return {
        text: selection.text,
        rects,
        range,
        textSegments: selection.textSegments.map((segment) => ({
            endOffset: segment.endOffset,
            path: [...segment.path],
            startOffset: segment.startOffset,
        })),
    }
}
function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
            if (typeof reader.result === 'string') {
                resolve(reader.result)
                return
            }
            reject(new Error('Could not read proxied resource.'))
        }
        reader.onerror = () =>
            reject(new Error('Could not read proxied resource.'))
        reader.readAsDataURL(blob)
    })
}
async function fetchResourceAsDataUrl(
    resourceUrl: string,
    proxy: HighlightProxyServiceInterface,
): Promise<string | null> {
    const response = await proxy.fetchResource(
        buildProxyResourceFetchUrl(resourceUrl),
    )
    if (!response.ok) {
        return null
    }
    return blobToDataUrl(await response.blob())
}
async function fetchResourceText(
    resourceUrl: string,
    proxy: HighlightProxyServiceInterface,
): Promise<string | null> {
    const response = await proxy.fetchResource(
        buildProxyResourceFetchUrl(resourceUrl),
    )
    if (!response.ok) {
        return null
    }
    return response.text()
}
async function inlineResourceAttribute(params: {
    node: Element
    attribute: string
    baseUrl: string
    proxy: HighlightProxyServiceInterface
}): Promise<void> {
    const resourceUrl = resolveExportResourceUrl(
        params.node.getAttribute(params.attribute),
        params.baseUrl,
    )
    if (!resourceUrl) {
        return
    }
    const dataUrl = await fetchResourceAsDataUrl(resourceUrl, params.proxy)
    if (dataUrl) {
        params.node.setAttribute(params.attribute, dataUrl)
    } else {
        params.node.removeAttribute(params.attribute)
    }
}
function getFirstSrcSetCandidate(value: string | null): string | null {
    return value?.split(',')[0]?.trim().split(/\s+/)[0] ?? null
}
async function inlineSrcSetAttribute(params: {
    node: Element
    baseUrl: string
    proxy: HighlightProxyServiceInterface
}): Promise<void> {
    const resourceUrl = resolveExportResourceUrl(
        getFirstSrcSetCandidate(params.node.getAttribute('srcset')),
        params.baseUrl,
    )
    params.node.removeAttribute('srcset')
    params.node.removeAttribute('sizes')
    if (!resourceUrl) {
        return
    }
    const dataUrl = await fetchResourceAsDataUrl(resourceUrl, params.proxy)
    if (!dataUrl) {
        return
    }
    if (params.node.localName === 'source') {
        params.node.setAttribute('srcset', dataUrl)
    } else if (params.node.hasAttribute('src')) {
        params.node.setAttribute('src', dataUrl)
    } else if (params.node.hasAttribute('href')) {
        params.node.setAttribute('href', dataUrl)
    }
}
async function inlineCssText(
    cssText: string,
    baseUrl: string,
    proxy: HighlightProxyServiceInterface,
    depth = 0,
): Promise<string> {
    let output = cssText
    if (depth < 3) {
        const imports = Array.from(
            output.matchAll(
                /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^'");\s]+))(?:\s*\))?[^;]*;/gi,
            ),
        )
        for (const match of imports) {
            const importUrl = resolveExportResourceUrl(
                match[1] ?? match[2] ?? match[3] ?? null,
                baseUrl,
            )
            if (!importUrl) {
                output = output.replace(match[0], '')
                continue
            }
            const importedCss =
                (await fetchResourceText(importUrl, proxy)) ?? ''
            output = output.replace(
                match[0],
                await inlineCssText(importedCss, importUrl, proxy, depth + 1),
            )
        }
    }
    const urls = Array.from(
        output.matchAll(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*?))\s*\)/gi),
    )
    for (const match of urls) {
        const resourceUrl = resolveExportResourceUrl(
            match[1] ?? match[2] ?? match[3] ?? null,
            baseUrl,
        )
        if (!resourceUrl) {
            continue
        }
        const dataUrl = await fetchResourceAsDataUrl(resourceUrl, proxy)
        output = output.replace(
            match[0],
            dataUrl ? `url("${dataUrl}")` : 'none',
        )
    }
    return output
}
async function inlineStylesheetLinks(
    clone: HTMLElement,
    baseUrl: string,
    proxy: HighlightProxyServiceInterface,
): Promise<void> {
    const stylesheetLinks = Array.from(
        clone.querySelectorAll<HTMLLinkElement>(
            'link[rel~="stylesheet"][href]',
        ),
    )
    for (const link of stylesheetLinks) {
        const stylesheetUrl = resolveExportResourceUrl(
            link.getAttribute('href'),
            baseUrl,
        )
        if (!stylesheetUrl) {
            continue
        }
        const cssText = await fetchResourceText(stylesheetUrl, proxy)
        if (cssText == null) {
            continue
        }
        const style = document.createElement('style')
        style.textContent = await inlineCssText(cssText, stylesheetUrl, proxy)
        link.replaceWith(style)
    }
}
function stripRemainingCssResourceUrls(
    cssText: string,
    baseUrl: string,
): string {
    let output = cssText.replace(
        /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^'");\s]+))(?:\s*\))?[^;]*;/gi,
        (match, doubleQuotedUrl, singleQuotedUrl, bareUrl) =>
            resolveExportResourceUrl(
                doubleQuotedUrl ?? singleQuotedUrl ?? bareUrl ?? null,
                baseUrl,
            )
                ? ''
                : match,
    )
    output = output.replace(
        /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*?))\s*\)/gi,
        (match, doubleQuotedUrl, singleQuotedUrl, bareUrl) =>
            resolveExportResourceUrl(
                doubleQuotedUrl ?? singleQuotedUrl ?? bareUrl ?? null,
                baseUrl,
            )
                ? 'none'
                : match,
    )
    return output
}
function stripRemainingResourceReferences(
    clone: HTMLElement,
    baseUrl: string,
): void {
    clone
        .querySelectorAll(
            'link[href], img[src], source[src], source[srcset], image, use, video[poster], audio[src], video[src], track[src], embed[src], object[data], input[type="image"][src]',
        )
        .forEach((node) => {
            for (const attribute of [
                'href',
                'src',
                'srcset',
                'poster',
                'data',
            ]) {
                if (
                    resolveExportResourceUrl(
                        node.getAttribute(attribute),
                        baseUrl,
                    )
                ) {
                    node.removeAttribute(attribute)
                }
            }
            const xlinkHref = node
                .getAttributeNS(XLINK_NAMESPACE, 'href')
                ?.trim()
            if (
                xlinkHref != null &&
                !xlinkHref.startsWith('#') &&
                !/^data:/i.test(xlinkHref)
            ) {
                node.removeAttributeNS(XLINK_NAMESPACE, 'href')
            }
        })
    clone.querySelectorAll('[style]').forEach((node) => {
        const style = node.getAttribute('style')
        if (style?.includes('url(') || style?.includes('@import')) {
            node.setAttribute(
                'style',
                stripRemainingCssResourceUrls(style, baseUrl),
            )
        }
    })
    clone.querySelectorAll('style').forEach((node) => {
        node.textContent = stripRemainingCssResourceUrls(
            node.textContent ?? '',
            baseUrl,
        )
    })
}
function stripStylesForCanvasFallback(clone: HTMLElement): void {
    clone
        .querySelectorAll(
            'style, link, picture, source, img, image, video, audio, embed, object',
        )
        .forEach((node) => node.remove())
    clone.querySelectorAll('[style]').forEach((node) => {
        node.removeAttribute('style')
    })
    clone.querySelectorAll('*').forEach((node) => {
        const element = node as HTMLElement
        element.style.fontFamily = getComputedStyle(
            document.documentElement,
        ).fontFamily
        element.style.backgroundImage = 'none'
        element.style.listStyleImage = 'none'
        element.style.cursor = 'auto'
    })
}
function isVisibleStyle(style: CSSStyleDeclaration): boolean {
    return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        Number(style.opacity || '1') > 0
    )
}
function isTransparentColor(value: string): boolean {
    return (
        !value ||
        value === 'transparent' ||
        /^rgba\([^,]+,[^,]+,[^,]+,\s*0\s*\)$/i.test(value) ||
        /^hsla\([^,]+,[^,]+,[^,]+,\s*0\s*\)$/i.test(value)
    )
}
function rectIntersectsCrop(
    rect: DOMRect,
    crop: ReturnType<typeof getFrameCropRect>,
): boolean {
    return (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.x + rect.width > crop.x &&
        rect.y + rect.height > crop.y &&
        rect.x < crop.x + crop.width &&
        rect.y < crop.y + crop.height
    )
}
function selectionRectIntersectsCrop(
    rect: HighlightAnimatorRect,
    crop: ReturnType<typeof getFrameCropRect>,
): boolean {
    return (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.x + rect.width > crop.x &&
        rect.y + rect.height > crop.y &&
        rect.x < crop.x + crop.width &&
        rect.y < crop.y + crop.height
    )
}
type HighlightAnimatorRect = HighlightAnimatorSelection['rects'][number]
function removeLivePreviewOverlay(frameDocument: Document): void {
    livePreviewDomRestores.get(frameDocument)?.()
    livePreviewDomRestores.delete(frameDocument)
    frameDocument.getElementById(LIVE_PREVIEW_OVERLAY_ID)?.remove()
    frameDocument.getElementById(LIVE_PREVIEW_STYLE_ID)?.remove()
    ;(
        frameDocument.defaultView as WindowWithCustomHighlights | null
    )?.CSS?.highlights?.delete(LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME)
}
function applyLivePreviewTextHighlight(params: {
    frameDocument: Document
    selection: HighlightAnimatorSelection
    color: string
    durationMs: number
    textColor?: string
}): void {
    const frameWindow = params.frameDocument
        .defaultView as WindowWithCustomHighlights | null
    const cssWithHighlights = frameWindow?.CSS
    const highlightConstructor = frameWindow?.Highlight
    if (
        !cssWithHighlights?.highlights ||
        !highlightConstructor ||
        !frameWindow ||
        !params.selection.range
    ) {
        return
    }
    cssWithHighlights.highlights.delete(LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME)
    const sourceRange = params.selection.range.cloneRange()
    const selectedTextLength = sourceRange.toString().length
    const startedAt = frameWindow.performance.now()
    const collectTextSegments = () => {
        const root = sourceRange.commonAncestorContainer
        const walker = params.frameDocument.createTreeWalker(
            root.nodeType === Node.TEXT_NODE
                ? (root.parentNode ?? params.frameDocument.body)
                : root,
            NodeFilter.SHOW_TEXT,
            {
                acceptNode: (node) => {
                    try {
                        return sourceRange.intersectsNode(node)
                            ? NodeFilter.FILTER_ACCEPT
                            : NodeFilter.FILTER_REJECT
                    } catch {
                        return NodeFilter.FILTER_REJECT
                    }
                },
            },
        )
        const segments: Array<{
            node: Text
            startOffset: number
            endOffset: number
            length: number
        }> = []
        let node = walker.nextNode()
        while (node) {
            const textNode = node as Text
            const startOffset =
                textNode === sourceRange.startContainer
                    ? sourceRange.startOffset
                    : 0
            const endOffset =
                textNode === sourceRange.endContainer
                    ? sourceRange.endOffset
                    : textNode.length
            const length = Math.max(0, endOffset - startOffset)
            if (length > 0) {
                segments.push({
                    node: textNode,
                    startOffset,
                    endOffset,
                    length,
                })
            }
            node = walker.nextNode()
        }
        return segments
    }
    const textSegments = collectTextSegments()
    if (selectedTextLength <= 0 || textSegments.length === 0) {
        return
    }
    const updateHighlight = (timestamp: number) => {
        if (!params.frameDocument.getElementById(LIVE_PREVIEW_OVERLAY_ID)) {
            cssWithHighlights.highlights?.delete(
                LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME,
            )
            return
        }
        const progress = clamp(
            (timestamp - startedAt) / params.durationMs,
            0,
            1,
        )
        const visibleCharacters = Math.round(selectedTextLength * progress)
        if (visibleCharacters <= 0) {
            cssWithHighlights.highlights?.delete(
                LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME,
            )
        } else {
            const highlightRange = sourceRange.cloneRange()
            let remainingCharacters = visibleCharacters
            let endNode = textSegments[0].node
            let endOffset = textSegments[0].startOffset
            for (const segment of textSegments) {
                if (remainingCharacters <= segment.length) {
                    endNode = segment.node
                    endOffset = segment.startOffset + remainingCharacters
                    break
                }
                remainingCharacters -= segment.length
                endNode = segment.node
                endOffset = segment.endOffset
            }
            highlightRange.setEnd(endNode, endOffset)
            cssWithHighlights.highlights?.set(
                LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME,
                new highlightConstructor(highlightRange),
            )
        }
        if (progress < 1) {
            frameWindow.requestAnimationFrame(updateHighlight)
        }
    }
    frameWindow.requestAnimationFrame(updateHighlight)
}
function createPreviewSegment(params: {
    frameDocument: Document
    rect: HighlightAnimatorRect
    color: string
    style: HighlightAnimatorStyle
    delayMs: number
    durationMs: number
}): {
    element: HTMLElement
    cursor?: HTMLElement
} {
    const { frameDocument, rect, style } = params
    const paddingX =
        style === 'text-marker'
            ? Math.max(8, rect.height * 0.38)
            : Math.max(3, rect.height * 0.16)
    const paddingY = Math.max(2, rect.height * 0.12)
    const element = frameDocument.createElement('div')
    element.className = `memex-highlight-animator-segment memex-highlight-animator-${style}`
    element.style.setProperty('--ha-color', params.color)
    element.style.setProperty('--ha-delay', `${params.delayMs}ms`)
    element.style.setProperty('--ha-duration', `${params.durationMs}ms`)
    if (style === 'chalk-underline') {
        element.style.left = `${rect.x}px`
        element.style.top = `${rect.y + rect.height + paddingY}px`
        element.style.width = `${rect.width}px`
        element.style.height = `${Math.max(6, rect.height * 0.22)}px`
    } else {
        element.style.left = `${rect.x - paddingX}px`
        element.style.top = `${rect.y - paddingY}px`
        element.style.width = `${rect.width + paddingX * 2}px`
        element.style.height = `${rect.height + paddingY * 2}px`
    }
    if (style === 'wiggly-marker') {
        const markerWidth = rect.width + paddingX * 2
        const markerHeight = rect.height + paddingY * 2
        const svg = frameDocument.createElementNS(
            'http://www.w3.org/2000/svg',
            'svg',
        )
        const buildScribblePath = (seed: number): string => {
            const points: string[] = []
            const step = 7
            const amplitude = Math.max(4, markerHeight * 0.28)
            for (let offset = 0; offset <= markerWidth + step; offset += step) {
                const direction = Math.floor((offset + seed) / step) % 2
                const sharpSwing = direction === 0 ? -amplitude : amplitude
                const jitter =
                    Math.sin((rect.x + offset + seed) * 0.91) *
                        amplitude *
                        0.32 +
                    Math.sin((rect.y + offset + seed) * 0.37) * amplitude * 0.22
                const y = markerHeight * 0.54 + sharpSwing + jitter
                points.push(
                    `${offset === 0 ? 'M' : 'L'} ${Math.min(offset, markerWidth)} ${y}`,
                )
            }
            return points.join(' ')
        }
        svg.setAttribute('viewBox', `0 0 ${markerWidth} ${markerHeight}`)
        svg.setAttribute('preserveAspectRatio', 'none')
        ;[0, 5, 11].forEach((seed, index) => {
            const path = frameDocument.createElementNS(
                'http://www.w3.org/2000/svg',
                'path',
            )
            path.setAttribute('d', buildScribblePath(seed))
            path.setAttribute('fill', 'none')
            path.setAttribute('stroke', params.color)
            path.setAttribute('stroke-linecap', 'round')
            path.setAttribute('stroke-linejoin', 'round')
            path.setAttribute(
                'stroke-width',
                `${Math.max(3, markerHeight * (0.18 + index * 0.04))}`,
            )
            path.setAttribute('opacity', `${0.42 - index * 0.08}`)
            svg.append(path)
        })
        element.append(svg)
    }
    if (style === 'cursor-select') {
        const cursor = frameDocument.createElement('div')
        cursor.className = 'memex-highlight-animator-cursor'
        cursor.style.setProperty('--ha-cursor-distance', `${rect.width}px`)
        cursor.style.setProperty('--ha-delay', `${params.delayMs}ms`)
        cursor.style.setProperty('--ha-duration', `${params.durationMs}ms`)
        cursor.style.left = `${rect.x}px`
        cursor.style.top = `${rect.y - paddingY - 2}px`
        cursor.style.height = `${rect.height + paddingY * 2 + 4}px`
        element.append(cursor)
        return {
            element,
            cursor,
        }
    }
    return {
        element,
    }
}
function collectRangeTextSegments(range: Range): Array<{
    node: Text
    startOffset: number
    endOffset: number
}> {
    const ownerDocument = range.commonAncestorContainer.ownerDocument
    if (!ownerDocument) {
        return []
    }
    const root = range.commonAncestorContainer
    const walker = ownerDocument.createTreeWalker(
        root.nodeType === Node.TEXT_NODE
            ? (root.parentNode ?? ownerDocument.body)
            : root,
        NodeFilter.SHOW_TEXT,
        {
            acceptNode: (node) => {
                try {
                    return range.intersectsNode(node)
                        ? NodeFilter.FILTER_ACCEPT
                        : NodeFilter.FILTER_REJECT
                } catch {
                    return NodeFilter.FILTER_REJECT
                }
            },
        },
    )
    const segments: Array<{
        node: Text
        startOffset: number
        endOffset: number
    }> = []
    let node = walker.nextNode()
    while (node) {
        const textNode = node as Text
        const startOffset =
            textNode === range.startContainer ? range.startOffset : 0
        const endOffset =
            textNode === range.endContainer ? range.endOffset : textNode.length
        if (endOffset > startOffset) {
            segments.push({
                node: textNode,
                startOffset,
                endOffset,
            })
        }
        node = walker.nextNode()
    }
    return segments
}
function createDomBackedRangePreview(params: {
    frameDocument: Document
    selection: HighlightAnimatorSelection
    color: string
    textColor: string
    style: HighlightAnimatorStyle
    durationMs: number
    mode: 'inline' | 'layered'
}): HighlightAnimatorSelection | null {
    if (!params.selection.range) {
        return null
    }
    const range = params.selection.range.cloneRange()
    const segments = collectRangeTextSegments(range)
    if (segments.length === 0) {
        return null
    }
    const timedSegments = segments.map((segment) => ({
        ...segment,
        length: Math.max(0, segment.endOffset - segment.startOffset),
    }))
    const totalSelectedCharacters = timedSegments.reduce(
        (sum, segment) => sum + segment.length,
        0,
    )
    let elapsedMs = 0
    const segmentTimings = timedSegments.map((segment) => {
        const durationMs =
            totalSelectedCharacters > 0
                ? Math.max(
                      120,
                      (params.durationMs * segment.length) /
                          totalSelectedCharacters,
                  )
                : params.durationMs
        const timing = {
            delayMs: elapsedMs,
            durationMs,
        }
        elapsedMs += durationMs
        return timing
    })
    const wrappers: HTMLElement[] = []
    const selectedTextNodes: Text[] = []
    try {
        for (
            let segmentIndex = timedSegments.length - 1;
            segmentIndex >= 0;
            segmentIndex -= 1
        ) {
            const segment = timedSegments[segmentIndex]
            const timing = segmentTimings[segmentIndex]
            let selectedNode = segment.node
            if (segment.endOffset < selectedNode.length) {
                selectedNode.splitText(segment.endOffset)
            }
            if (segment.startOffset > 0) {
                selectedNode = selectedNode.splitText(segment.startOffset)
            }
            const wrapper = params.frameDocument.createElement('span')
            const background = params.frameDocument.createElement('span')
            const text = params.frameDocument.createElement('span')
            wrapper.className = `memex-highlight-animator-dom-wrap memex-highlight-animator-dom-${params.mode} memex-highlight-animator-dom-${params.style}`
            wrapper.style.setProperty('--ha-color', params.color)
            wrapper.style.setProperty('--ha-text-color', params.textColor)
            wrapper.style.setProperty(
                '--ha-delay',
                `${params.mode === 'inline' ? timing.delayMs : 0}ms`,
            )
            wrapper.style.setProperty(
                '--ha-duration',
                `${params.mode === 'inline' ? timing.durationMs : params.durationMs}ms`,
            )
            background.className = 'memex-highlight-animator-dom-bg'
            text.className = 'memex-highlight-animator-dom-text'
            selectedNode.parentNode?.insertBefore(wrapper, selectedNode)
            text.append(selectedNode)
            wrapper.append(background, text)
            wrappers.unshift(wrapper)
            selectedTextNodes.unshift(selectedNode)
        }
        livePreviewDomRestores.set(params.frameDocument, () => {
            for (const wrapper of wrappers) {
                const parent = wrapper.parentNode
                if (!parent) {
                    continue
                }
                const text = wrapper.querySelector(
                    '.memex-highlight-animator-dom-text',
                )
                if (text) {
                    for (
                        let child = text.firstChild;
                        child != null;
                        child = text.firstChild
                    ) {
                        parent.insertBefore(child, wrapper)
                    }
                }
                wrapper.remove()
                parent.normalize()
            }
        })
        const syntheticRange = params.frameDocument.createRange()
        const firstTextNode = selectedTextNodes[0]
        const lastTextNode = selectedTextNodes[selectedTextNodes.length - 1]
        syntheticRange.setStart(firstTextNode, 0)
        syntheticRange.setEnd(lastTextNode, lastTextNode.length)
        return {
            text: params.selection.text,
            rects: wrappers.flatMap((wrapper) =>
                Array.from(wrapper.getClientRects())
                    .filter((rect) => rect.width > 0 && rect.height > 0)
                    .map((rect) => ({
                        x: rect.x,
                        y: rect.y,
                        width: rect.width,
                        height: rect.height,
                    })),
            ),
            range: syntheticRange,
        }
    } catch {
        livePreviewDomRestores.get(params.frameDocument)?.()
        livePreviewDomRestores.delete(params.frameDocument)
        return null
    }
}
function getDomPreviewTiming(
    frameWindow: Window,
    element: Element,
    fallbackDurationMs: number,
): {
    delay: number
    duration: number
} {
    const style = frameWindow.getComputedStyle(element)
    const delay = Number.parseFloat(style.getPropertyValue('--ha-delay'))
    const duration = Number.parseFloat(style.getPropertyValue('--ha-duration'))
    return {
        delay: Number.isFinite(delay) ? delay : 0,
        duration: Number.isFinite(duration) ? duration : fallbackDurationMs,
    }
}
function playDomBackedRangePreviewAnimation(params: {
    frameDocument: Document
    frameWindow: Window
    durationMs: number
    textColor: string
}): void {
    params.frameWindow.requestAnimationFrame(() => {
        params.frameDocument
            .querySelectorAll<HTMLElement>(
                '.memex-highlight-animator-dom-layered .memex-highlight-animator-dom-bg',
            )
            .forEach((background) => {
                const wrapper = background.closest(
                    '.memex-highlight-animator-dom-wrap',
                )
                const timing = getDomPreviewTiming(
                    params.frameWindow,
                    wrapper ?? background,
                    params.durationMs,
                )
                background.animate(
                    [
                        {
                            clipPath: 'inset(0 100% 0 0)',
                        },
                        {
                            clipPath: 'inset(0 0 0 0)',
                        },
                    ],
                    {
                        ...timing,
                        easing: 'linear',
                        fill: 'forwards',
                    },
                )
            })
        params.frameDocument
            .querySelectorAll<HTMLElement>(
                '.memex-highlight-animator-dom-inline',
            )
            .forEach((wrapper) => {
                const timing = getDomPreviewTiming(
                    params.frameWindow,
                    wrapper,
                    params.durationMs,
                )
                const style = params.frameWindow.getComputedStyle(wrapper)
                const startSize =
                    style.getPropertyValue('--ha-bg-size-start').trim() ||
                    '0 100%'
                const targetSize =
                    style.getPropertyValue('--ha-bg-size-target').trim() ||
                    '100% 100%'
                wrapper.animate(
                    [
                        {
                            backgroundSize: startSize,
                        },
                        {
                            backgroundSize: targetSize,
                        },
                    ],
                    {
                        ...timing,
                        easing: 'linear',
                        fill: 'forwards',
                    },
                )
            })
        params.frameDocument
            .querySelectorAll<HTMLElement>(
                '.memex-highlight-animator-dom-cursor-select .memex-highlight-animator-dom-text',
            )
            .forEach((text) => {
                const wrapper = text.closest(
                    '.memex-highlight-animator-dom-wrap',
                )
                const timing = getDomPreviewTiming(
                    params.frameWindow,
                    wrapper ?? text,
                    params.durationMs,
                )
                const currentColor =
                    params.frameWindow.getComputedStyle(text).color
                text.animate(
                    [
                        {
                            color: currentColor,
                        },
                        {
                            color: params.textColor,
                        },
                    ],
                    {
                        ...timing,
                        easing: 'steps(1, end)',
                        fill: 'forwards',
                    },
                )
            })
    })
}
function renderLivePreviewOverlay(params: {
    iframe: HTMLIFrameElement
    crop: ReturnType<typeof getFrameCropRect>
    selection: HighlightAnimatorSelection
    color: string
    textColor: string
    style: HighlightAnimatorStyle
    layerMode: MarkupLayerMode
    durationMs: number
}): {
    selection?: HighlightAnimatorSelection
    success: boolean
} {
    const frameDocument = params.iframe.contentDocument
    if (!frameDocument?.body) {
        return {
            success: false,
        }
    }
    removeLivePreviewOverlay(frameDocument)
    const rects = params.selection.rects.filter((rect) =>
        selectionRectIntersectsCrop(rect, params.crop),
    )
    if (!params.selection.text || rects.length === 0) {
        return {
            success: false,
        }
    }
    const shouldUseDomBackedPreview = params.layerMode === 'behind-text'
    const shouldUseTextHighlight = false
    if (shouldUseTextHighlight) {
        applyLivePreviewTextHighlight({
            frameDocument,
            selection: params.selection,
            color: params.color,
            durationMs: params.durationMs,
            textColor: params.textColor,
        })
    }
    const styleElement = frameDocument.createElement('style')
    styleElement.id = LIVE_PREVIEW_STYLE_ID
    styleElement.textContent = `
        ${
            shouldUseTextHighlight
                ? `::highlight(${LIVE_PREVIEW_TEXT_HIGHLIGHT_NAME}) {
                    background-color: ${params.color};
                    color: ${params.textColor};
                }`
                : ''
        }

        #${LIVE_PREVIEW_OVERLAY_ID} {
            position: fixed;
            inset: 0;
            z-index: 2147483647;
            pointer-events: none;
            overflow: hidden;
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-segment {
            position: fixed;
            box-sizing: border-box;
            transform-origin: left center;
            clip-path: inset(0 100% 0 0);
            will-change: clip-path;
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-text-marker {
            border-radius: 999px 38% 999px 44%;
            background:
                linear-gradient(95deg, transparent 0 4%, var(--ha-color) 4% 96%, transparent 96% 100%),
                repeating-linear-gradient(
                    -7deg,
                    transparent 0 7px,
                    color-mix(in srgb, var(--ha-color) 78%, transparent) 7px 14px
                );
            mix-blend-mode: multiply;
            opacity: 0.42;
            transform: rotate(-0.7deg);
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-cursor-select {
            border-radius: 3px;
            background: var(--ha-color);
            opacity: 0.32;
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-chalk-underline {
            border-bottom: max(3px, 0.42em) solid var(--ha-color);
            border-radius: 999px;
            opacity: 0.86;
            transform: rotate(-0.6deg);
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-wiggly-marker {
            overflow: visible;
            opacity: 0.58;
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-wiggly-marker svg {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            overflow: visible;
        }

        #${LIVE_PREVIEW_OVERLAY_ID} .memex-highlight-animator-cursor {
            position: fixed;
            width: 2px;
            background: ${getComputedStyle(document.documentElement).getPropertyValue('--foreground')};
            opacity: 0;
        }

        .memex-highlight-animator-dom-wrap {
            box-decoration-break: clone;
            -webkit-box-decoration-break: clone;
        }

        .memex-highlight-animator-dom-layered {
            position: relative;
            isolation: isolate;
            padding: 0 0.22em;
            margin: 0 -0.22em;
        }

        .memex-highlight-animator-dom-layered .memex-highlight-animator-dom-bg {
            position: absolute;
            z-index: 0;
            pointer-events: none;
            inset: 8% -0.12em 6%;
            transform-origin: left center;
            clip-path: inset(0 100% 0 0);
        }

        .memex-highlight-animator-dom-layered .memex-highlight-animator-dom-text {
            position: relative;
            z-index: 1;
        }

        .memex-highlight-animator-dom-layered.memex-highlight-animator-dom-text-marker .memex-highlight-animator-dom-bg {
            border-radius: 999px 38% 999px 44%;
            background:
                linear-gradient(95deg, transparent 0 4%, var(--ha-color) 4% 96%, transparent 96% 100%),
                repeating-linear-gradient(
                    -7deg,
                    transparent 0 7px,
                    color-mix(in srgb, var(--ha-color) 78%, transparent) 7px 14px
                );
            opacity: 0.68;
            transform: rotate(-0.7deg);
        }

        .memex-highlight-animator-dom-layered.memex-highlight-animator-dom-cursor-select .memex-highlight-animator-dom-bg {
            border-radius: 3px;
            background: var(--ha-color);
            opacity: 0.34;
        }

        .memex-highlight-animator-dom-layered.memex-highlight-animator-dom-chalk-underline .memex-highlight-animator-dom-bg {
            inset: auto 0.02em -0.08em 0.02em;
            height: max(0.18em, 3px);
            border-radius: 999px;
            background: var(--ha-color);
            opacity: 0.86;
            transform: rotate(-0.6deg);
        }

        .memex-highlight-animator-dom-layered.memex-highlight-animator-dom-wiggly-marker .memex-highlight-animator-dom-bg {
            inset: 8% -0.12em 4%;
            border-radius: 999px 42% 999px 45%;
            background:
                radial-gradient(
                    70% 48% at 18% 58%,
                    color-mix(in srgb, var(--ha-color) 44%, transparent) 0 58%,
                    transparent 62%
                ),
                radial-gradient(
                    72% 44% at 64% 43%,
                    color-mix(in srgb, var(--ha-color) 36%, transparent) 0 56%,
                    transparent 61%
                ),
                repeating-linear-gradient(
                    108deg,
                    transparent 0 5px,
                    color-mix(in srgb, var(--ha-color) 34%, transparent) 5px 9px,
                    transparent 9px 14px
                );
            opacity: 0.7;
        }

        .memex-highlight-animator-dom-inline {
            background-position: left center;
            background-repeat: no-repeat;
            background-size: var(--ha-bg-size-start, 0 100%);
            padding: 0 var(--ha-inline-padding, 0.22em);
            margin: 0 calc(var(--ha-inline-padding, 0.22em) * -1);
        }

        .memex-highlight-animator-dom-inline .memex-highlight-animator-dom-bg {
            display: none;
        }

        .memex-highlight-animator-dom-inline .memex-highlight-animator-dom-text {
            position: relative;
        }

        .memex-highlight-animator-dom-inline.memex-highlight-animator-dom-text-marker {
            --ha-inline-padding: 0.34em;
            --ha-bg-size-start: 0 100%, 0 100%;
            --ha-bg-size-target: 100% 100%, 100% 100%;
            border-radius: 999px 38% 999px 44%;
            background-image:
                linear-gradient(
                    95deg,
                    transparent 0 4%,
                    color-mix(in srgb, var(--ha-color) 58%, transparent) 4% 96%,
                    transparent 96% 100%
                ),
                repeating-linear-gradient(
                    -7deg,
                    transparent 0 7px,
                    color-mix(in srgb, var(--ha-color) 42%, transparent) 7px 14px
                );
        }

        .memex-highlight-animator-dom-inline.memex-highlight-animator-dom-cursor-select {
            --ha-bg-size-target: 100% 100%;
            border-radius: 3px;
            background-image: linear-gradient(
                color-mix(in srgb, var(--ha-color) 34%, transparent),
                color-mix(in srgb, var(--ha-color) 34%, transparent)
            );
        }

        .memex-highlight-animator-dom-inline.memex-highlight-animator-dom-chalk-underline {
            --ha-inline-padding: 0.04em;
            --ha-bg-size-start: 0 max(0.18em, 3px);
            --ha-bg-size-target: 100% max(0.18em, 3px);
            background-image: linear-gradient(var(--ha-color), var(--ha-color));
            background-position: left 94%;
        }

        .memex-highlight-animator-dom-inline.memex-highlight-animator-dom-wiggly-marker {
            --ha-inline-padding: 0.26em;
            --ha-bg-size-start: 0 100%, 0 100%, 0 100%;
            --ha-bg-size-target: 100% 100%, 100% 100%, 100% 100%;
            background-image:
                radial-gradient(
                    70% 48% at 18% 58%,
                    color-mix(in srgb, var(--ha-color) 44%, transparent) 0 58%,
                    transparent 62%
                ),
                radial-gradient(
                    72% 44% at 64% 43%,
                    color-mix(in srgb, var(--ha-color) 36%, transparent) 0 56%,
                    transparent 61%
                ),
                repeating-linear-gradient(
                    108deg,
                    transparent 0 5px,
                    color-mix(in srgb, var(--ha-color) 34%, transparent) 5px 9px,
                    transparent 9px 14px
                );
        }

    `
    const overlay = frameDocument.createElement('div')
    overlay.id = LIVE_PREVIEW_OVERLAY_ID
    const totalWidth = rects.reduce((sum, rect) => sum + rect.width, 0)
    let elapsedMs = 0
    const animations: Array<{
        element: HTMLElement
        cursor?: HTMLElement
        delayMs: number
        durationMs: number
        width: number
    }> = []
    frameDocument.head.append(styleElement)
    if (shouldUseDomBackedPreview) {
        const syntheticSelection = createDomBackedRangePreview({
            frameDocument,
            selection: params.selection,
            color: params.color,
            textColor: params.textColor,
            style: params.style,
            durationMs: params.durationMs,
            mode: rects.length === 1 ? 'layered' : 'inline',
        })
        if (!syntheticSelection) {
            styleElement.remove()
            return {
                success: false,
            }
        }
        frameDocument.body.append(overlay)
        if (params.iframe.contentWindow) {
            playDomBackedRangePreviewAnimation({
                frameDocument,
                frameWindow: params.iframe.contentWindow,
                durationMs: params.durationMs,
                textColor: params.textColor,
            })
        }
        return {
            selection: syntheticSelection,
            success: true,
        }
    }
    for (const rect of rects) {
        const rectDurationMs =
            totalWidth > 0
                ? Math.max(120, (params.durationMs * rect.width) / totalWidth)
                : params.durationMs
        const previewSegment = createPreviewSegment({
            frameDocument,
            rect,
            color: params.color,
            style: params.style,
            delayMs: elapsedMs,
            durationMs: rectDurationMs,
        })
        overlay.append(previewSegment.element)
        animations.push({
            ...previewSegment,
            delayMs: elapsedMs,
            durationMs: rectDurationMs,
            width: rect.width,
        })
        elapsedMs += rectDurationMs
    }
    frameDocument.body.append(overlay)
    void overlay.offsetWidth
    params.iframe.contentWindow?.requestAnimationFrame(() => {
        animations.forEach((animation) => {
            animation.element.animate(
                [
                    {
                        clipPath: 'inset(0 100% 0 0)',
                    },
                    {
                        clipPath: 'inset(0 0 0 0)',
                    },
                ],
                {
                    delay: animation.delayMs,
                    duration: animation.durationMs,
                    easing: 'linear',
                    fill: 'forwards',
                },
            )
            animation.cursor?.animate(
                [
                    {
                        opacity: 1,
                        transform: 'translateX(0)',
                    },
                    {
                        opacity: 1,
                        transform: `translateX(${animation.width}px)`,
                        offset: 0.96,
                    },
                    {
                        opacity: 0,
                        transform: `translateX(${animation.width}px)`,
                    },
                ],
                {
                    delay: animation.delayMs,
                    duration: animation.durationMs,
                    easing: 'linear',
                    fill: 'forwards',
                },
            )
        })
    })
    return {
        success: true,
    }
}
function getCanvasSafeFont(style: CSSStyleDeclaration): string {
    return (
        style.font ||
        `${style.fontStyle} ${style.fontVariant} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    )
}
function renderSafeDomCanvas(params: {
    frameDocument: Document
    crop: ReturnType<typeof getFrameCropRect>
    output: {
        width: number
        height: number
    }
}): HTMLCanvasElement {
    const canvas = document.createElement('canvas')
    canvas.width = params.output.width
    canvas.height = params.output.height
    const context = canvas.getContext('2d')
    if (!context) {
        throw new Error('Canvas rendering is not available.')
    }
    const scaleX = params.output.width / params.crop.width
    const scaleY = params.output.height / params.crop.height
    context.fillStyle = getComputedStyle(
        document.documentElement,
    ).getPropertyValue('--background')
    context.fillRect(0, 0, params.output.width, params.output.height)
    context.save()
    context.scale(scaleX, scaleY)
    context.translate(-params.crop.x, -params.crop.y)
    const elements = Array.from(
        params.frameDocument.body?.querySelectorAll<HTMLElement>('*') ?? [],
    )
    for (const element of elements) {
        const style =
            params.frameDocument.defaultView?.getComputedStyle(element)
        if (!style || !isVisibleStyle(style)) {
            continue
        }
        if (!isTransparentColor(style.backgroundColor)) {
            context.fillStyle = style.backgroundColor
            Array.from(element.getClientRects()).forEach((rect) => {
                if (rectIntersectsCrop(rect, params.crop)) {
                    context.fillRect(rect.x, rect.y, rect.width, rect.height)
                }
            })
        }
    }
    const walker = params.frameDocument.createTreeWalker(
        params.frameDocument.body ?? params.frameDocument.documentElement,
        NodeFilter.SHOW_TEXT,
    )
    const range = params.frameDocument.createRange()
    let textNode = walker.nextNode()
    while (textNode) {
        const text = textNode.textContent ?? ''
        const parentElement = textNode.parentElement
        const style = parentElement
            ? params.frameDocument.defaultView?.getComputedStyle(parentElement)
            : null
        if (style && isVisibleStyle(style) && text.trim()) {
            context.fillStyle =
                style.color ||
                getComputedStyle(document.documentElement).getPropertyValue(
                    '--foreground',
                )
            context.font = getCanvasSafeFont(style)
            context.textBaseline = 'alphabetic'
            for (const match of text.matchAll(/\S+/g)) {
                const word = match[0]
                const start = match.index ?? 0
                range.setStart(textNode, start)
                range.setEnd(textNode, start + word.length)
                Array.from(range.getClientRects()).forEach((rect) => {
                    if (rectIntersectsCrop(rect, params.crop)) {
                        context.fillText(
                            word,
                            rect.x,
                            rect.y + rect.height * 0.82,
                        )
                    }
                })
            }
        }
        textNode = walker.nextNode()
    }
    range.detach()
    context.restore()
    return canvas
}
async function inlineCloneResourcesForCanvasExport(
    clone: HTMLElement,
    baseUrl: string,
    proxy: HighlightProxyServiceInterface,
): Promise<void> {
    clone
        .querySelectorAll('script, iframe, canvas')
        .forEach((node) => node.remove())
    await inlineStylesheetLinks(clone, baseUrl, proxy)
    await Promise.all(
        Array.from(
            clone.querySelectorAll(
                'img[src], image, source[srcset], input[type="image"][src], video[poster]',
            ),
        ).map(async (node) => {
            await inlineResourceAttribute({
                node,
                attribute: 'src',
                baseUrl,
                proxy,
            })
            await inlineResourceAttribute({
                node,
                attribute: 'href',
                baseUrl,
                proxy,
            })
            await inlineResourceAttribute({
                node,
                attribute: 'poster',
                baseUrl,
                proxy,
            })
            await inlineSrcSetAttribute({
                node,
                baseUrl,
                proxy,
            })
            const xlinkHref = resolveExportResourceUrl(
                node.getAttributeNS(XLINK_NAMESPACE, 'href'),
                baseUrl,
            )
            if (xlinkHref) {
                const dataUrl = await fetchResourceAsDataUrl(xlinkHref, proxy)
                if (dataUrl) {
                    node.setAttributeNS(XLINK_NAMESPACE, 'xlink:href', dataUrl)
                } else {
                    node.removeAttributeNS(XLINK_NAMESPACE, 'href')
                }
            }
        }),
    )
    await Promise.all(
        Array.from(clone.querySelectorAll('[style]')).map(async (node) => {
            const style = node.getAttribute('style')
            if (style?.includes('url(')) {
                node.setAttribute(
                    'style',
                    await inlineCssText(style, baseUrl, proxy),
                )
            }
        }),
    )
    await Promise.all(
        Array.from(clone.querySelectorAll('style')).map(async (node) => {
            node.textContent = await inlineCssText(
                node.textContent ?? '',
                baseUrl,
                proxy,
            )
        }),
    )
    stripRemainingResourceReferences(clone, baseUrl)
}
async function serializeFrameDocumentToSvg(params: {
    frameDocument: Document
    frameWindow: Window
    crop: ReturnType<typeof getFrameCropRect>
    output: {
        width: number
        height: number
    }
    mode?: 'inline' | 'fallback'
    proxy: HighlightProxyServiceInterface
}): Promise<string> {
    const { frameDocument, frameWindow, crop, output } = params
    const documentWidth = Math.max(
        frameDocument.documentElement.scrollWidth,
        frameDocument.body?.scrollWidth ?? 0,
        frameWindow.innerWidth,
    )
    const documentHeight = Math.max(
        frameDocument.documentElement.scrollHeight,
        frameDocument.body?.scrollHeight ?? 0,
        frameWindow.innerHeight,
    )
    const clone = frameDocument.documentElement.cloneNode(true) as HTMLElement
    if (!clone.querySelector('base[href]')) {
        const base = frameDocument.createElement('base')
        base.href = frameDocument.baseURI || frameDocument.location.href
        clone.querySelector('head')?.prepend(base)
    }
    const baseUrl = frameDocument.baseURI || frameDocument.location.href
    if (params.mode === 'fallback') {
        clone
            .querySelectorAll('script, iframe, canvas')
            .forEach((node) => node.remove())
        stripRemainingResourceReferences(clone, baseUrl)
        stripStylesForCanvasFallback(clone)
    } else {
        await inlineCloneResourcesForCanvasExport(clone, baseUrl, params.proxy)
    }
    const serializedDocument = new XMLSerializer().serializeToString(clone)
    const cropDocumentX = frameWindow.scrollX + crop.x
    const cropDocumentY = frameWindow.scrollY + crop.y
    const scaleX = output.width / crop.width
    const scaleY = output.height / crop.height
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${output.width}" height="${output.height}" viewBox="0 0 ${output.width} ${output.height}">
  <foreignObject width="${documentWidth}" height="${documentHeight}" transform="scale(${scaleX} ${scaleY}) translate(${-cropDocumentX} ${-cropDocumentY})">
    ${serializedDocument}
  </foreignObject>
</svg>`
}
function loadImage(src: string): Promise<HTMLImageElement> {
    const image = new Image()
    image.decoding = 'async'
    return new Promise((resolve, reject) => {
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error('Could not render page frame.'))
        image.src = src
    })
}
async function renderSvgToCanvas(params: {
    svg: string
    output: {
        width: number
        height: number
    }
}): Promise<{
    canvas: HTMLCanvasElement
    context: CanvasRenderingContext2D
}> {
    const svgUrl = URL.createObjectURL(
        new Blob([params.svg], {
            type: 'image/svg+xml;charset=utf-8',
        }),
    )
    try {
        const image = await loadImage(svgUrl)
        const canvas = document.createElement('canvas')
        canvas.width = params.output.width
        canvas.height = params.output.height
        const context = canvas.getContext('2d')
        if (!context) {
            throw new Error('Canvas rendering is not available.')
        }
        context.fillStyle = getComputedStyle(
            document.documentElement,
        ).getPropertyValue('--background')
        context.fillRect(0, 0, params.output.width, params.output.height)
        context.drawImage(
            image,
            0,
            0,
            params.output.width,
            params.output.height,
        )
        return {
            canvas,
            context,
        }
    } finally {
        URL.revokeObjectURL(svgUrl)
    }
}
async function captureFrameFromSameOriginIframe(params: {
    iframe: HTMLIFrameElement
    crop: ReturnType<typeof getFrameCropRect>
    output: {
        width: number
        height: number
    }
    fallbackSelection: HighlightAnimatorSelection
    proxy: HighlightProxyServiceInterface
}): Promise<HighlightAnimatorFrameCapture | null> {
    let frameDocument: Document | null = null
    let frameWindow: Window | null = null
    try {
        frameDocument = params.iframe.contentDocument
        frameWindow = params.iframe.contentWindow
        // Force a same-origin access check while still inside the try block.
        void frameDocument?.documentElement
    } catch {
        return null
    }
    if (!frameDocument || !frameWindow || !frameDocument.documentElement) {
        return null
    }
    const output = {
        width: Math.max(1, Math.round(params.output.width)),
        height: Math.max(1, Math.round(params.output.height)),
    }
    const selection = getDocumentSelection(frameWindow)
    const effectiveSelection = cloneHighlightAnimatorSelection(
        selection.text ? selection : params.fallbackSelection,
    )
    let svg: string
    svg = await serializeFrameDocumentToSvg({
        frameDocument,
        frameWindow,
        crop: params.crop,
        output,
        proxy: params.proxy,
    })
    let { canvas } = await renderSvgToCanvas({
        svg,
        output,
    })
    const scaleX = output.width / params.crop.width
    const scaleY = output.height / params.crop.height
    const rects = effectiveSelection.rects
        .map((rect) => ({
            x: (rect.x - params.crop.x) * scaleX,
            y: (rect.y - params.crop.y) * scaleY,
            width: rect.width * scaleX,
            height: rect.height * scaleY,
        }))
        .filter(
            (rect) =>
                rect.x + rect.width > 0 &&
                rect.y + rect.height > 0 &&
                rect.x < output.width &&
                rect.y < output.height,
        )
    let dataUrl: string
    try {
        dataUrl = canvas.toDataURL('image/png')
    } catch (error) {
        if (
            !(error instanceof DOMException) ||
            error.name !== 'SecurityError'
        ) {
            throw new Error('Could not export this page frame.')
        }
        canvas = renderSafeDomCanvas({
            frameDocument,
            crop: params.crop,
            output,
        })
        dataUrl = canvas.toDataURL('image/png')
    }
    return {
        dataUrl,
        width: output.width,
        height: output.height,
        text: effectiveSelection.text,
        rects,
    }
}
function downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export interface HighlightAnimatorLogicDependencies {
    proxy: HighlightProxyServiceInterface
    publicOrigin: string
}
export interface HighlightAnimatorLogicState {
    urlInput: string
    loadedUrl: string | null
    urlError: string | null
    frame: FrameRect
    pageFrameSize: PageFrameSize
    color: string
    colorHexInput: string
    textColor: string
    textColorHexInput: string
    isColorPickerOpen: boolean
    isTextColorPickerOpen: boolean
    style: HighlightAnimatorStyle
    markupLayerMode: MarkupLayerMode
    speedDurationMs: number
    isFrameLoaded: boolean
    frameLoadState: TaskState
    frameLoadError: string | null
    proxyFrameHtml: string | null
    exportFormat: HighlightAnimatorExportFormat | null
    exportState: TaskState
    loadVideoSupportState: TaskState
    loadVideoSupportError: string | null
    exportError: string | null
    videoSupport: VideoSupport
}
export class HighlightAnimatorLogic extends Logic<
    { initialInputs: HighlightAnimatorLogicDependencies },
    HighlightAnimatorLogicState
> {
    readonly iframeRef: { current: HTMLIFrameElement | null } = {
        current: null,
    }
    readonly surfaceRef: { current: HTMLDivElement | null } = { current: null }
    private dragState: DragState | null = null
    private pageFrameDragState: PageFrameDragState | null = null
    private activeFrameId = createFrameId()
    private isLivePreviewVisible = false
    private selection: HighlightAnimatorSelection = {
        text: '',
        rects: [],
    }
    private frameLoadRequest = new LatestRequest(this.signal)
    private cleanupDirectSelectionListener: (() => void) | null = null
    private previewReplayTimer: number | null = null
    constructor(deps: { initialInputs: HighlightAnimatorLogicDependencies }) {
        super({
            deps,

            initialState: {
                urlInput: getInitialUrl(),
                loadedUrl: null,
                urlError: null,
                frame: DEFAULT_FRAME,
                pageFrameSize: DEFAULT_PAGE_FRAME_SIZE,
                color: DEFAULT_COLOR,
                colorHexInput: DEFAULT_COLOR,
                textColor: DEFAULT_TEXT_COLOR,
                textColorHexInput: DEFAULT_TEXT_COLOR,
                isColorPickerOpen: false,
                isTextColorPickerOpen: false,
                style: 'chalk-underline',
                markupLayerMode: 'behind-text',
                speedDurationMs: DEFAULT_SPEED_DURATION_MS,
                isFrameLoaded: false,
                frameLoadState: 'pristine',
                frameLoadError: null,
                proxyFrameHtml: null,
                exportFormat: null,
                exportState: 'pristine',
                loadVideoSupportState: 'pristine',
                loadVideoSupportError: null,
                exportError: null,
                videoSupport: {
                    webm: true,
                    mp4: true,
                },
            },
        })
    }
    protected async onInitialize(): Promise<void> {
        this.frameLoadRequest = new LatestRequest(this.signal)
        const initialUrl = normalizeWebsiteUrl(this.state.urlInput)
        if (initialUrl) {
            this.setState({
                loadedUrl: initialUrl,
                urlInput: initialUrl,
            })
            this.loadProxyFrame()
        }
        let failure:
            | {
                  error: unknown
              }
            | undefined
        void this.executeTask('loadVideoSupport', async () => {
            try {
                const module = await import('./export')
                this.setState({
                    videoSupport: module.getVideoExportSupport(),
                })
            } catch (error) {
                failure = {
                    error,
                }
                throw error
            }
        }).then(() => {
            if (failure) throw failure.error
        })
    }
    protected async onCleanup(): Promise<void> {
        this.disconnectAnimator()
    }
    private disconnectAnimator = (): void => {
        this.frameLoadRequest.cancel()
        this.cleanupDirectSelectionListener?.()
        this.cleanupDirectSelectionListener = null
        if (this.previewReplayTimer != null) {
            window.clearTimeout(this.previewReplayTimer)
            this.previewReplayTimer = null
        }
        this.clearLivePreview()
    }
    readonly animationStyles: AnimationStyleConfig[] = ANIMATION_STYLES
    readonly markupLayerModes: MarkupLayerModeConfig[] = MARKUP_LAYER_MODES
    get proxyFrameUrl(): string | null {
        return this.getProxyFrameUrl(this.state)
    }
    getProxyFrameUrl(
        state: Readonly<HighlightAnimatorLogicState>,
    ): string | null {
        return state.loadedUrl
            ? buildProxyFrameUrl(
                  state.loadedUrl,
                  this.activeFrameId,
                  this.currentInputs.publicOrigin,
              )
            : null
    }
    get proxyHtmlFetchUrl(): string | null {
        if (import.meta.env.PROD) return this.proxyFrameUrl
        return this.state.loadedUrl
            ? buildProxyHtmlFetchUrl(this.state.loadedUrl, this.activeFrameId)
            : null
    }
    get proxyFrameSrcDoc(): string | null {
        return this.getProxyFrameSrcDoc(this.state)
    }
    getProxyFrameSrcDoc(
        state: Readonly<HighlightAnimatorLogicState>,
    ): string | null {
        const proxyFrameUrl = this.getProxyFrameUrl(state)
        return state.proxyFrameHtml && proxyFrameUrl
            ? buildFrameSrcDoc(state.proxyFrameHtml, proxyFrameUrl)
            : null
    }
    get exportOptions(): ExportOption[] {
        return this.getExportOptions(this.state)
    }
    getExportOptions(
        state: Readonly<HighlightAnimatorLogicState>,
    ): ExportOption[] {
        return [
            {
                id: 'png',
                label: 'PNG',
                isSupported: true,
            },
            {
                id: 'webp',
                label: 'WebP',
                isSupported: true,
            },
            {
                id: 'gif',
                label: 'GIF',
                isSupported: true,
            },
            {
                id: 'webm',
                label: 'WebM',
                isSupported: state.videoSupport.webm,
            },
            {
                id: 'mp4',
                label: 'MP4',
                isSupported: state.videoSupport.mp4,
            },
        ]
    }
    get colorHexError(): string | null {
        return this.getColorHexError(this.state.colorHexInput)
    }
    getColorHexError(colorHexInput: string): string | null {
        return colorHexInput.trim() && !normalizeHexColor(colorHexInput)
            ? 'Enter a valid hex color.'
            : null
    }
    get textColorHexError(): string | null {
        return this.getTextColorHexError(this.state.textColorHexInput)
    }
    getTextColorHexError(textColorHexInput: string): string | null {
        return textColorHexInput.trim() && !normalizeHexColor(textColorHexInput)
            ? 'Enter a valid hex color.'
            : null
    }
    get speedSliderValue(): number {
        return this.getSpeedSliderValue(this.state.speedDurationMs)
    }
    getSpeedSliderValue(speedDurationMs: number): number {
        return getSliderValueFromSpeedDuration(speedDurationMs)
    }
    get speedLabel(): string {
        return this.getSpeedLabel(this.state.speedDurationMs)
    }
    getSpeedLabel(speedDurationMs: number): string {
        return `${(DEFAULT_SPEED_DURATION_MS / speedDurationMs).toFixed(1)}x`
    }
    get urlInput(): string {
        return this.state.urlInput
    }
    get loadedUrl(): string | null {
        return this.state.loadedUrl
    }
    get urlError(): string | null {
        return this.state.urlError
    }
    get frame(): FrameRect {
        return this.state.frame
    }
    get pageFrameSize(): PageFrameSize {
        return this.state.pageFrameSize
    }
    get color(): string {
        return this.state.color
    }
    get colorHexInput(): string {
        return this.state.colorHexInput
    }
    get textColor(): string {
        return this.state.textColor
    }
    get textColorHexInput(): string {
        return this.state.textColorHexInput
    }
    get isColorPickerOpen(): boolean {
        return this.state.isColorPickerOpen
    }
    get isTextColorPickerOpen(): boolean {
        return this.state.isTextColorPickerOpen
    }
    get style(): HighlightAnimatorStyle {
        return this.state.style
    }
    get markupLayerMode(): MarkupLayerMode {
        return this.state.markupLayerMode
    }
    get speedDurationMs(): number {
        return this.state.speedDurationMs
    }
    get isFrameLoaded(): boolean {
        return this.state.isFrameLoaded
    }
    get isLoadingFrame(): boolean {
        return this.state.frameLoadState === 'running'
    }
    get frameLoadError(): string | null {
        return this.state.frameLoadError
    }
    get isExporting(): HighlightAnimatorExportFormat | null {
        return this.state.exportState === 'running'
            ? this.state.exportFormat
            : null
    }
    get exportError(): string | null {
        return this.state.exportError
    }
    setUrlInput = (urlInput: string): void => {
        this.setState({
            urlInput,
        })
    }
    setIsColorPickerOpen = (isColorPickerOpen: boolean): void => {
        this.setState({
            isColorPickerOpen,
        })
    }
    setIsTextColorPickerOpen = (isTextColorPickerOpen: boolean): void => {
        this.setState({
            isTextColorPickerOpen,
        })
    }
    loadUrl = (event?: { preventDefault: () => void }): void => {
        event?.preventDefault()
        const normalizedUrl = normalizeWebsiteUrl(this.state.urlInput)
        if (!normalizedUrl) {
            this.setState({
                urlError: 'Paste a valid public website URL.',
            })
            return
        }
        this.activeFrameId = createFrameId()
        this.selection = {
            text: '',
            rects: [],
        }
        this.cleanupDirectSelectionListener?.()
        this.cleanupDirectSelectionListener = null
        this.clearLivePreview()
        this.setState({
            loadedUrl: normalizedUrl,
            urlInput: normalizedUrl,
            urlError: null,
            isFrameLoaded: false,
            proxyFrameHtml: null,
            frameLoadError: null,
            pageFrameSize: DEFAULT_PAGE_FRAME_SIZE,
            exportError: null,
        })
        this.loadProxyFrame()
    }
    setColor = (nextColor: string): void => {
        const color = normalizeHexColor(nextColor)
        if (!color) return
        this.setState({
            color,
            colorHexInput: color,
        })
        this.scheduleReactivePreview()
    }
    setColorHexInput = (colorHexInput: string): void => {
        const color = normalizeHexColor(colorHexInput)
        this.setState(
            color
                ? {
                      colorHexInput,
                      color,
                  }
                : {
                      colorHexInput,
                  },
        )
        if (color) this.scheduleReactivePreview()
    }
    setTextColor = (nextColor: string): void => {
        const textColor = normalizeHexColor(nextColor)
        if (!textColor) return
        this.setState({
            textColor,
            textColorHexInput: textColor,
        })
        this.scheduleReactivePreview()
    }
    selectColorOption = (
        colorId: number,
        options: ReadonlyArray<{ id: string; value: string }>,
    ): void => {
        const selectedOption = options.find(
            (option) => Number(option.id) === colorId,
        )
        if (selectedOption) {
            this.setColor(selectedOption.value)
        }
        this.setIsColorPickerOpen(false)
    }
    selectTextColorOption = (
        colorId: number,
        options: ReadonlyArray<{ id: string; value: string }>,
    ): void => {
        const selectedOption = options.find(
            (option) => Number(option.id) === colorId,
        )
        if (selectedOption) {
            this.setTextColor(selectedOption.value)
        }
        this.setIsTextColorPickerOpen(false)
    }
    setTextColorHexInput = (textColorHexInput: string): void => {
        const textColor = normalizeHexColor(textColorHexInput)
        this.setState(
            textColor
                ? {
                      textColorHexInput,
                      textColor,
                  }
                : {
                      textColorHexInput,
                  },
        )
        if (textColor) this.scheduleReactivePreview()
    }
    onFrameLoad = (): void => {
        this.setState({
            isFrameLoaded: true,
        })
        this.installDirectSelectionListener()
    }
    startFrameDrag = (event: PointerDragEvent, mode: DragMode): void => {
        if (!this.surfaceRef.current) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        this.dragState = {
            mode,
            pointerId: event.pointerId,
            startClientX: event.clientX,
            startClientY: event.clientY,
            startFrame: this.state.frame,
        }
    }
    updateFrameDrag = (event: PointerDragEvent): void => {
        const dragState = this.dragState
        const surface = this.surfaceRef.current
        if (!dragState || !surface || dragState.pointerId !== event.pointerId)
            return
        const surfaceRect = surface.getBoundingClientRect()
        const deltaXPercent =
            ((event.clientX - dragState.startClientX) / surfaceRect.width) * 100
        const deltaYPercent =
            ((event.clientY - dragState.startClientY) / surfaceRect.height) *
            100
        this.setState({
            frame: clampFrame(
                dragState.mode === 'move'
                    ? {
                          ...dragState.startFrame,
                          x: dragState.startFrame.x + deltaXPercent,
                          y: dragState.startFrame.y + deltaYPercent,
                      }
                    : {
                          ...dragState.startFrame,
                          width: dragState.startFrame.width + deltaXPercent,
                          height: dragState.startFrame.height + deltaYPercent,
                      },
            ),
        })
        this.scheduleReactivePreview()
    }
    stopFrameDrag = (event: PointerDragEvent): void => {
        if (this.dragState?.pointerId === event.pointerId) this.dragState = null
    }
    startPageFrameResize = (event: PointerDragEvent): void => {
        if (!this.surfaceRef.current) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        this.pageFrameDragState = {
            pointerId: event.pointerId,
            startClientX: event.clientX,
            startClientY: event.clientY,
            startSize: this.state.pageFrameSize,
        }
    }
    updatePageFrameResize = (event: PointerDragEvent): void => {
        const dragState = this.pageFrameDragState
        const surface = this.surfaceRef.current
        if (!dragState || !surface || dragState.pointerId !== event.pointerId)
            return
        const surfaceRect = surface.getBoundingClientRect()
        this.setState({
            pageFrameSize: clampPageFrameSize({
                width:
                    dragState.startSize.width +
                    ((event.clientX - dragState.startClientX) /
                        surfaceRect.width) *
                        100,
                height:
                    dragState.startSize.height +
                    ((event.clientY - dragState.startClientY) /
                        surfaceRect.height) *
                        100,
            }),
        })
    }
    stopPageFrameResize = (event: PointerDragEvent): void => {
        if (this.pageFrameDragState?.pointerId === event.pointerId) {
            this.pageFrameDragState = null
        }
    }
    setMobilePageFrameSize = (): void => {
        const surface = this.surfaceRef.current
        this.setState({
            pageFrameSize: surface
                ? getMobilePageFrameSize(surface)
                : clampPageFrameSize({
                      width: 45,
                      height: 100,
                  }),
        })
    }
    setSpeedFromSliderValue = (nextValue: number): void => {
        this.setState({
            speedDurationMs: getSpeedDurationFromSliderValue(nextValue),
        })
        this.scheduleReactivePreview()
    }
    setStyle = (style: HighlightAnimatorStyle): void => {
        this.setState({
            style,
        })
        if (this.state.loadedUrl) {
            this.setState({
                exportError: null,
            })
            this.renderLivePreview(
                this.state.speedDurationMs,
                style,
                this.state.markupLayerMode,
            )
        }
    }
    setMarkupLayerMode = (markupLayerMode: MarkupLayerMode): void => {
        this.setState({
            markupLayerMode,
        })
        if (this.state.loadedUrl) {
            this.setState({
                exportError: null,
            })
            this.renderLivePreview(
                this.state.speedDurationMs,
                this.state.style,
                markupLayerMode,
            )
        }
    }
    exportAnimation = async (
        format: HighlightAnimatorExportFormat,
    ): Promise<void> => {
        const sourceUrl = this.state.loadedUrl
        const surface = this.surfaceRef.current
        if (!sourceUrl || !surface) {
            this.setState({
                exportError: 'Load a page before exporting.',
            })
            return
        }
        const option = this.exportOptions.find((item) => item.id === format)
        if (option?.isSupported === false) {
            this.setState({
                exportError: `${option.label} export is not supported by this browser.`,
            })
            return
        }
        await this.executeTask('export', async () => {
            this.setState({
                exportFormat: format,
            })
            try {
                const { exportHighlightAnimation } = await import('./export')
                const size = getFrameExportSize(surface, this.state.frame)
                const capture = await this.requestFrameCapture(size)
                if (!capture.text || capture.rects.length === 0) {
                    throw new Error(
                        'Select text inside the export frame before exporting.',
                    )
                }
                const result = await exportHighlightAnimation({
                    format,
                    frameImageDataUrl: capture.dataUrl,
                    highlightRects: capture.rects,
                    sourceUrl,
                    color: this.state.color,
                    textColor: this.state.textColor,
                    style: this.state.style,
                    width: capture.width,
                    height: capture.height,
                    durationMs: this.state.speedDurationMs,
                    fps: DEFAULT_FPS,
                })
                downloadBlob(result.blob, result.filename)
            } catch (error) {
                throw new Error(
                    error instanceof Error
                        ? error.message
                        : 'Could not export this animation.',
                )
            }
        })
    }
    private clearLivePreview(): void {
        try {
            const frameDocument = this.iframeRef.current?.contentDocument
            if (frameDocument) removeLivePreviewOverlay(frameDocument)
        } catch {
            // The preview is best-effort cleanup for the controlled iframe.
        }
        this.isLivePreviewVisible = false
    }
    private loadProxyFrame(): void {
        const proxyHtmlFetchUrl = this.proxyHtmlFetchUrl
        const signal = this.frameLoadRequest.start()
        if (!proxyHtmlFetchUrl) {
            this.setState({
                proxyFrameHtml: null,
                frameLoadError: null,
                frameLoadState: 'pristine',
            })
            this.clearLivePreview()
            return
        }
        this.setState({
            frameLoadState: 'running',
            isFrameLoaded: false,
            proxyFrameHtml: null,
            frameLoadError: null,
        })
        this.clearLivePreview()
        void this.currentInputs.proxy
            .fetchFrameHtml(proxyHtmlFetchUrl, signal)
            .then(async (response) => {
                const responseText = await response.text()
                if (!response.ok)
                    throw new Error(
                        responseText ||
                            `Reader proxy returned ${response.status}.`,
                    )
                return responseText
            })
            .then((proxyFrameHtml) => {
                if (!signal.aborted)
                    this.setState({
                        proxyFrameHtml,
                        frameLoadState: 'success',
                    })
            })
            .catch((error) => {
                if (!signal.aborted) {
                    this.setState({
                        frameLoadState: 'error',
                        frameLoadError:
                            error instanceof Error
                                ? error.message
                                : 'Could not load the website page.',
                    })
                }
            })
    }
    private installDirectSelectionListener(): void {
        this.cleanupDirectSelectionListener?.()
        const iframe = this.iframeRef.current
        if (!iframe || !this.proxyFrameSrcDoc) return
        try {
            const frameDocument = iframe.contentDocument
            const frameWindow = iframe.contentWindow
            if (!frameDocument || !frameWindow) return
            let selectionTimeout: number | undefined
            const handleDirectSelectionChange = () => {
                if (selectionTimeout) window.clearTimeout(selectionTimeout)
                selectionTimeout = window.setTimeout(() => {
                    selectionTimeout = undefined
                    const selection = getDocumentSelection(frameWindow)
                    if (!selection.text.trim()) return
                    this.selection = cloneHighlightAnimatorSelection(selection)
                    removeLivePreviewOverlay(frameDocument)
                }, 80)
            }
            for (const eventName of [
                'selectionchange',
                'mouseup',
                'keyup',
                'touchend',
            ] as const) {
                frameDocument.addEventListener(
                    eventName,
                    handleDirectSelectionChange,
                )
            }
            this.cleanupDirectSelectionListener = () => {
                if (selectionTimeout) window.clearTimeout(selectionTimeout)
                for (const eventName of [
                    'selectionchange',
                    'mouseup',
                    'keyup',
                    'touchend',
                ] as const) {
                    frameDocument.removeEventListener(
                        eventName,
                        handleDirectSelectionChange,
                    )
                }
            }
        } catch {
            this.cleanupDirectSelectionListener = null
        }
    }
    private requestFrameCapture(output: {
        width: number
        height: number
    }): Promise<HighlightAnimatorFrameCapture> {
        const iframe = this.iframeRef.current
        const surface = this.surfaceRef.current
        if (!iframe || !surface || !this.proxyFrameSrcDoc)
            return Promise.reject(new Error('Load a page before exporting.'))
        const iframeRect = iframe.getBoundingClientRect()
        const crop = getFrameCropRect({
            frame: this.state.frame,
            iframe,
            surface,
        })
        if (
            crop.x < -1 ||
            crop.y < -1 ||
            crop.x + crop.width > iframeRect.width + 1 ||
            crop.y + crop.height > iframeRect.height + 1
        ) {
            return Promise.reject(
                new Error(
                    'Keep the export frame inside the website page frame before exporting.',
                ),
            )
        }
        return captureFrameFromSameOriginIframe({
            iframe,
            crop,
            output,
            fallbackSelection: this.selection,
            proxy: this.currentInputs.proxy,
        }).then((capture) => {
            if (!capture)
                throw new Error(
                    'The highlighted page must be loaded through the same-origin reader proxy before preview or export.',
                )
            return capture
        })
    }
    private renderLivePreview(
        durationMs: number,
        style = this.state.style,
        layerMode = this.state.markupLayerMode,
    ): boolean {
        const iframe = this.iframeRef.current
        const surface = this.surfaceRef.current
        if (
            !this.state.loadedUrl ||
            !iframe ||
            !surface ||
            !this.proxyFrameSrcDoc
        ) {
            this.setState({
                exportError: 'Load a page before generating a preview.',
            })
            return false
        }
        const iframeRect = iframe.getBoundingClientRect()
        const crop = getFrameCropRect({
            frame: this.state.frame,
            iframe,
            surface,
        })
        if (
            crop.x < -1 ||
            crop.y < -1 ||
            crop.x + crop.width > iframeRect.width + 1 ||
            crop.y + crop.height > iframeRect.height + 1
        ) {
            this.setState({
                exportError:
                    'Keep the export frame inside the website page frame before generating a preview.',
            })
            return false
        }
        const frameWindow = iframe.contentWindow
        const frameDocument = iframe.contentDocument
        if (frameDocument) removeLivePreviewOverlay(frameDocument)
        const currentSelection = frameWindow
            ? getDocumentSelection(frameWindow)
            : this.selection
        if (currentSelection.text)
            this.selection = cloneHighlightAnimatorSelection(currentSelection)
        const selection =
            frameDocument && !currentSelection.text
                ? (recreateSelectionFromSynthetic(
                      frameDocument,
                      this.selection,
                  ) ?? cloneHighlightAnimatorSelection(this.selection))
                : cloneHighlightAnimatorSelection(this.selection)
        const previewResult = renderLivePreviewOverlay({
            iframe,
            crop,
            selection,
            color: this.state.color,
            textColor: this.state.textColor,
            style,
            layerMode,
            durationMs,
        })
        if (!previewResult.success) {
            this.setState({
                exportError:
                    'Select text inside the export frame before generating a preview.',
            })
            this.isLivePreviewVisible = false
            return false
        }
        frameWindow?.getSelection()?.removeAllRanges()
        this.isLivePreviewVisible = true
        return true
    }
    private scheduleReactivePreview(): void {
        if (!this.isLivePreviewVisible) return
        if (this.previewReplayTimer != null)
            window.clearTimeout(this.previewReplayTimer)
        this.previewReplayTimer = window.setTimeout(() => {
            this.previewReplayTimer = null
            this.setState({
                exportError: null,
            })
            this.renderLivePreview(this.state.speedDurationMs)
        }, 0)
    }
}
