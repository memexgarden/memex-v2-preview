import {
    PdfAnnotationBorderStyle,
    PdfAnnotationName,
    PdfAnnotationSubtype,
    PdfBlendMode,
    PdfStandardFont,
    PdfTextAlignment,
    PdfVerticalAlignment,
    type PdfAnnotationFlagName,
    type PdfAnnotationObject,
    type PdfHighlightAnnoObject,
    type Rect,
    type SearchResult,
} from '@embedpdf/models'
import type {
    InkSelector,
    PageObjectSelector,
    PageSelector,
    PageShapeSelector,
    PageTextPositionSelector,
    PdfPagePoint,
    PdfPageRect,
    Selector,
    ShapeSelector,
    TextPositionSelector,
    TextQuoteSelector,
    TextRegionSelector,
} from '@/features/annotations/types/api'
import { mapUserTextSelectorContentIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import type {
    DrawingSelectorEntity,
    ImageSelectorEntity,
    PdfContentEntity,
    SelectorEntity,
    TextSelectorEntity,
} from '@app/common/features/page-interactions/types'

const PDF_SEARCH_QUERY_MAX_LENGTH = 300
export const PDF_PAGE_COORDINATE_SYSTEM = {
    coordinateSpace: 'pdf-page',
    origin: 'top-left',
    units: 'points',
} as const
const PDF_PRINT_FLAGS: PdfAnnotationFlagName[] = ['print']
const PDF_TEXT_MARKUP_OPACITY = 1
const PDF_SHAPE_STROKE_OPACITY = 1
const PDF_INK_OPACITY = 1
export const PDF_INK_HIGHLIGHTER_OPACITY = 0.35

export type EmbedPdfFormattedSelection = {
    pageIndex: number
    rect: Rect
    segmentRects: Rect[]
}

export type EmbedPdfSelectionDocumentState = {
    selection: {
        start: { page: number; index: number }
        end: { page: number; index: number }
    } | null
    slices: Record<number, { start: number; count: number }>
}

export type EmbedPdfTextSelectionData = {
    formattedSelection: EmbedPdfFormattedSelection[]
    highlightRects: Record<number, Rect[]>
    boundingRects: Array<{ page: number; rect: Rect }>
    selectedTextParts: string[]
    selectedText: string
    selectionState: EmbedPdfSelectionDocumentState
}

export type NativePdfAnnotationKind =
    | 'highlight'
    | 'underline'
    | 'strikeout'
    | 'squiggly'

export type NativePdfAnnotationStyle = {
    selectorId: string
    colorValue: string
    annotationKind?: NativePdfAnnotationKind
    contents?: string
    opacity?: number
    strokeWidth?: number
}

function getMemexSelectorDescriptors(selector: unknown): Selector[] {
    const position =
        selector != null &&
        typeof selector === 'object' &&
        'position' in selector
            ? selector.position
            : null
    const rawSelectors =
        position != null &&
        typeof position === 'object' &&
        !Array.isArray(position)
            ? (position as { selectors?: unknown }).selectors
            : null
    if (!Array.isArray(rawSelectors)) {
        return []
    }

    return rawSelectors.filter(
        (descriptor): descriptor is Selector =>
            descriptor != null &&
            typeof descriptor === 'object' &&
            'type' in descriptor &&
            typeof descriptor.type === 'string',
    )
}

function isTextRegionSelector(
    descriptor: Selector,
): descriptor is TextRegionSelector {
    return descriptor.type === 'TextRegionSelector'
}

function isPageTextPositionSelector(
    descriptor: Selector,
): descriptor is PageTextPositionSelector {
    return descriptor.type === 'PageTextPositionSelector'
}

function isPageShapeSelector(
    descriptor: Selector,
): descriptor is PageShapeSelector {
    return descriptor.type === 'PageShapeSelector'
}

function isInkSelector(descriptor: Selector): descriptor is InkSelector {
    return descriptor.type === 'InkSelector'
}

function isPageObjectSelector(
    descriptor: Selector,
): descriptor is PageObjectSelector {
    return descriptor.type === 'PageObjectSelector'
}

function getPageSelectorIndex(selectors: Selector[]): number | null {
    const pageSelector = selectors.find(
        (descriptor): descriptor is PageSelector =>
            descriptor.type === 'PageSelector' &&
            typeof descriptor.index === 'number',
    )
    return pageSelector?.index ?? null
}

function getLegacyShapeSelector(
    selectors: Selector[],
): ShapeSelector | undefined {
    return selectors.find(
        (descriptor): descriptor is ShapeSelector =>
            descriptor.type === 'ShapeSelector',
    )
}

function hasModernPdfGeometrySelector(selectors: Selector[]): boolean {
    return selectors.some(
        (descriptor) =>
            descriptor.type === 'TextRegionSelector' ||
            descriptor.type === 'PageShapeSelector' ||
            descriptor.type === 'InkSelector' ||
            descriptor.type === 'PageObjectSelector',
    )
}

function legacyPdfYToTopLeftY(
    y: number,
    view: ShapeSelector['view'] | undefined,
): number {
    if (!view) {
        return y
    }
    return view.top - y
}

function legacyShapeSelectorToPageShapeSelector(params: {
    selector: ShapeSelector
    pageIndex: number
}): PageShapeSelector | null {
    if (params.selector.shape.type !== 'rect') {
        return null
    }

    const left = Math.min(
        params.selector.shape.left,
        params.selector.shape.right,
    )
    const right = Math.max(
        params.selector.shape.left,
        params.selector.shape.right,
    )
    const pdfTop = Math.max(
        params.selector.shape.top,
        params.selector.shape.bottom,
    )
    const pdfBottom = Math.min(
        params.selector.shape.top,
        params.selector.shape.bottom,
    )

    return {
        type: 'PageShapeSelector',
        ...PDF_PAGE_COORDINATE_SYSTEM,
        pageIndex: params.pageIndex,
        shape: {
            type: 'rectangle',
            rect: {
                origin: {
                    x: left,
                    y: legacyPdfYToTopLeftY(pdfTop, params.selector.view),
                },
                size: {
                    width: right - left,
                    height: pdfTop - pdfBottom,
                },
            },
        },
    }
}

function legacyDrawingStrokesToInkSelector(params: {
    selector: DrawingSelectorEntity
    descriptors: Selector[]
    pageIndex: number
}): InkSelector | null {
    const shapeSelector = getLegacyShapeSelector(params.descriptors)
    const strokes = params.selector.drawing.strokes
        .map((stroke) => ({
            points: stroke.points.map((point) => ({
                x: point.x,
                y: legacyPdfYToTopLeftY(point.y, shapeSelector?.view),
            })),
            width: stroke.width,
        }))
        .filter((stroke) => stroke.points.length >= 2)

    if (strokes.length === 0) {
        return null
    }

    return {
        type: 'InkSelector',
        ...PDF_PAGE_COORDINATE_SYSTEM,
        pageIndex: params.pageIndex,
        strokes,
    }
}

function getRenderablePdfSelectorDescriptors(
    selector: SelectorEntity,
): Selector[] {
    const descriptors = getMemexSelectorDescriptors(selector)
    if (hasModernPdfGeometrySelector(descriptors)) {
        return descriptors
    }

    const pageIndex = getPageSelectorIndex(descriptors)
    if (pageIndex == null) {
        return descriptors
    }

    const legacyShapeSelector = getLegacyShapeSelector(descriptors)
    const convertedShapeSelector = legacyShapeSelector
        ? legacyShapeSelectorToPageShapeSelector({
              selector: legacyShapeSelector,
              pageIndex,
          })
        : null

    if (selector.selector_type === 'drawing') {
        const convertedInkSelector = legacyDrawingStrokesToInkSelector({
            selector,
            descriptors,
            pageIndex,
        })
        return [
            ...descriptors,
            ...(convertedInkSelector ? [convertedInkSelector] : []),
            ...(convertedShapeSelector ? [convertedShapeSelector] : []),
        ]
    }

    return [
        ...descriptors,
        ...(convertedShapeSelector ? [convertedShapeSelector] : []),
    ]
}

export function getMemexPdfTextSelectorQuote(
    selector: TextSelectorEntity,
): string {
    const quoteSelector = getMemexSelectorDescriptors(selector).find(
        (descriptor): descriptor is TextQuoteSelector =>
            descriptor.type === 'TextQuoteSelector',
    )
    return quoteSelector?.exact?.trim() || selector.quote?.trim() || ''
}

export function getMemexPdfTextSelectorPageIndex(
    selector: TextSelectorEntity,
): number | null {
    const descriptors = getMemexSelectorDescriptors(selector)
    const pageSelector = descriptors.find(
        (descriptor): descriptor is PageSelector =>
            descriptor.type === 'PageSelector' &&
            typeof descriptor.index === 'number',
    )
    if (pageSelector) {
        return pageSelector.index
    }

    const textRegionSelector = descriptors.find(isTextRegionSelector)
    const textRegion = textRegionSelector?.regions.find(
        (region) => typeof region.pageIndex === 'number',
    )
    if (textRegion) {
        return textRegion.pageIndex
    }

    return typeof selector.page_number === 'number'
        ? selector.page_number - 1
        : null
}

export function getMemexPdfTextSelectorPositionRange(
    selector: TextSelectorEntity,
): { start?: number; end?: number } {
    const descriptors = getMemexSelectorDescriptors(selector)
    const pageIndex = getMemexPdfTextSelectorPageIndex(selector)
    const pagePositionSelector = descriptors.find(isPageTextPositionSelector)
    const pagePositionRange = pagePositionSelector?.ranges.find(
        (range) => pageIndex == null || range.pageIndex === pageIndex,
    )
    if (pagePositionRange) {
        return {
            start: pagePositionRange.start,
            end: pagePositionRange.end,
        }
    }

    const positionSelector = descriptors.find(
        (descriptor): descriptor is TextPositionSelector =>
            descriptor.type === 'TextPositionSelector',
    )

    return {
        start:
            typeof positionSelector?.start === 'number'
                ? positionSelector.start
                : selector.start,
        end:
            typeof positionSelector?.end === 'number'
                ? positionSelector.end
                : selector.end,
    }
}

export function normalizePdfSearchQuery(value: string): string {
    return value
        .replace(/\u00ad/g, '')
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
}

function trimPdfSearchQuery(value: string): string {
    return value.length > PDF_SEARCH_QUERY_MAX_LENGTH
        ? value.slice(0, PDF_SEARCH_QUERY_MAX_LENGTH).trim()
        : value
}

export function getMemexPdfTextSelectorSearchQueries(
    selector: TextSelectorEntity,
): string[] {
    const quote = getMemexPdfTextSelectorQuote(selector)
    if (!quote) {
        return []
    }

    const normalizedQuote = normalizePdfSearchQuery(quote)
    const lineQueries = quote
        .split(/[\r\n]+/)
        .map(normalizePdfSearchQuery)
        .filter((line) => line.length >= 12)
        .sort((a, b) => b.length - a.length)

    return [
        trimPdfSearchQuery(quote.trim()),
        trimPdfSearchQuery(normalizedQuote),
        ...lineQueries.map(trimPdfSearchQuery),
    ].filter(
        (query, index, queries) =>
            query.length > 0 && queries.indexOf(query) === index,
    )
}

export function getPdfExternalId(entity: PdfContentEntity): string {
    return (
        entity.external_id ??
        entity.canonical_fingerprint ??
        entity.url ??
        entity.id
    )
}

export function getSinglePageSelectionOffsets(
    data: EmbedPdfTextSelectionData,
): { pageIndex?: number; start?: number; end?: number } {
    const selection = data.selectionState.selection
    if (!selection || selection.start.page !== selection.end.page) {
        return {}
    }

    const slice = data.selectionState.slices[selection.start.page]
    if (!slice) {
        return {}
    }

    return {
        pageIndex: selection.start.page,
        start: slice.start,
        end: slice.start + slice.count,
    }
}

export function selectionToSelectors(
    data: EmbedPdfTextSelectionData,
): Selector[] {
    const firstSelection = data.formattedSelection[0]
    if (!firstSelection) {
        return []
    }

    const pageIndexes = [
        ...new Set(
            data.formattedSelection.map((selection) => selection.pageIndex),
        ),
    ]
    const { pageIndex, start, end } = getSinglePageSelectionOffsets(data)

    return [
        {
            type: 'TextQuoteSelector',
            exact: data.selectedText,
        },
        ...(pageIndex != null && start != null && end != null
            ? [
                  {
                      type: 'PageTextPositionSelector',
                      ranges: [
                          {
                              pageIndex,
                              start,
                              end,
                          },
                      ],
                  } satisfies PageTextPositionSelector,
              ]
            : []),
        {
            type: 'PageSelector',
            index: firstSelection.pageIndex,
        },
        {
            type: 'TextRegionSelector',
            regions: pageIndexes.map((pageIndex) => ({
                ...PDF_PAGE_COORDINATE_SYSTEM,
                pageIndex,
                rects: data.formattedSelection
                    .filter((selection) => selection.pageIndex === pageIndex)
                    .flatMap((selection) => selection.segmentRects),
            })),
        },
    ]
}

export async function buildMemexPdfTextSelectorFromEmbedPdfSelection(params: {
    data: EmbedPdfTextSelectionData
    entity: PdfContentEntity
    userId: string
    targetId?: string | null
    color?: number
}): Promise<TextSelectorEntity> {
    const selectors = selectionToSelectors(params.data)
    if (selectors.length === 0 || !params.data.selectedText) {
        throw new Error('No EmbedPDF text selection found')
    }

    const firstSelection = params.data.formattedSelection[0]
    const { start, end } = getSinglePageSelectionOffsets(params.data)
    const pageNumber = firstSelection.pageIndex + 1
    const externalId = getPdfExternalId(params.entity)
    const selectorId = await mapUserTextSelectorContentIdDeterministic({
        externalId,
        quote: params.data.selectedText,
        pageNumber,
        start,
        end,
    })
    const now = Date.now()

    return {
        id: selectorId,
        target_id: params.targetId ?? params.entity.id,
        type: 'selector',
        selector_type: 'text_selector',
        external_id: externalId,
        quote: params.data.selectedText,
        color: params.color ?? 1,
        position: {
            selectors,
        },
        created_at: now,
        updated_at: now,
    }
}

function getBoundingRect(rects: PdfPageRect[]): PdfPageRect | null {
    if (rects.length === 0) {
        return null
    }

    const left = Math.min(...rects.map((rect) => rect.origin.x))
    const top = Math.min(...rects.map((rect) => rect.origin.y))
    const right = Math.max(
        ...rects.map((rect) => rect.origin.x + rect.size.width),
    )
    const bottom = Math.max(
        ...rects.map((rect) => rect.origin.y + rect.size.height),
    )

    return {
        origin: { x: left, y: top },
        size: { width: right - left, height: bottom - top },
    }
}

function getBoundingRectFromPoints(
    points: PdfPagePoint[],
    padding = 0,
): PdfPageRect | null {
    if (points.length === 0) {
        return null
    }

    const left = Math.min(...points.map((point) => point.x)) - padding
    const top = Math.min(...points.map((point) => point.y)) - padding
    const right = Math.max(...points.map((point) => point.x)) + padding
    const bottom = Math.max(...points.map((point) => point.y)) + padding
    return {
        origin: { x: left, y: top },
        size: { width: right - left, height: bottom - top },
    }
}

function getAnnotationSubtype(kind: NativePdfAnnotationKind) {
    if (kind === 'underline') {
        return PdfAnnotationSubtype.UNDERLINE
    }
    if (kind === 'strikeout') {
        return PdfAnnotationSubtype.STRIKEOUT
    }
    if (kind === 'squiggly') {
        return PdfAnnotationSubtype.SQUIGGLY
    }
    return PdfAnnotationSubtype.HIGHLIGHT
}

export function getPdfTextSelectorMarkupType(
    selector: TextSelectorEntity,
): NativePdfAnnotationKind {
    const position = selector.position
    const pdfMarkupType =
        position != null &&
        typeof position === 'object' &&
        !Array.isArray(position) &&
        'pdfMarkupType' in position
            ? position.pdfMarkupType
            : null

    if (
        pdfMarkupType === 'underline' ||
        pdfMarkupType === 'strikeout' ||
        pdfMarkupType === 'squiggly'
    ) {
        return pdfMarkupType
    }

    return 'highlight'
}

function buildTextMarkupAnnotations(params: {
    textRegionSelector: TextRegionSelector
    style: NativePdfAnnotationStyle
}): PdfAnnotationObject[] {
    const annotationType = getAnnotationSubtype(
        params.style.annotationKind ?? 'highlight',
    )
    const regions = params.textRegionSelector.regions.filter(
        (region) => region.rects.length > 0,
    )

    return regions.flatMap((region, index) => {
        const rect = getBoundingRect(region.rects)
        if (!rect) {
            return []
        }

        return [
            {
                id:
                    regions.length === 1
                        ? params.style.selectorId
                        : `${params.style.selectorId}:${region.pageIndex}:${index}`,
                created: new Date(),
                modified: new Date(),
                flags: PDF_PRINT_FLAGS,
                type: annotationType,
                blendMode:
                    annotationType === PdfAnnotationSubtype.HIGHLIGHT
                        ? PdfBlendMode.Multiply
                        : PdfBlendMode.Normal,
                strokeColor: params.style.colorValue,
                opacity: params.style.opacity ?? PDF_TEXT_MARKUP_OPACITY,
                pageIndex: region.pageIndex,
                rect,
                segmentRects: region.rects,
                contents: params.style.contents,
                custom: {
                    memexSelectorId: params.style.selectorId,
                },
            },
        ]
    })
}

function buildShapeAnnotation(params: {
    selector: PageShapeSelector
    style: NativePdfAnnotationStyle
}): PdfAnnotationObject[] {
    const common = {
        id: params.style.selectorId,
        created: new Date(),
        modified: new Date(),
        flags: PDF_PRINT_FLAGS,
        pageIndex: params.selector.pageIndex,
        contents: params.style.contents,
        color: 'transparent',
        opacity:
            params.selector.opacity ??
            params.style.opacity ??
            PDF_SHAPE_STROKE_OPACITY,
        strokeWidth: params.style.strokeWidth ?? 4,
        strokeColor: params.style.colorValue,
        strokeStyle: PdfAnnotationBorderStyle.SOLID,
        custom: {
            memexSelectorId: params.style.selectorId,
        },
    }

    const { shape } = params.selector
    if (shape.type === 'rectangle') {
        return [
            {
                ...common,
                type: PdfAnnotationSubtype.SQUARE,
                rect: shape.rect,
                rotation: shape.rotation,
                unrotatedRect: shape.unrotatedRect,
            },
        ]
    }

    if (shape.type === 'ellipse') {
        return [
            {
                ...common,
                type: PdfAnnotationSubtype.CIRCLE,
                rect: shape.rect,
                rotation: shape.rotation,
                unrotatedRect: shape.unrotatedRect,
            },
        ]
    }

    if (shape.type === 'line') {
        const rect = getBoundingRectFromPoints(
            [shape.start, shape.end],
            common.strokeWidth,
        )
        if (!rect) {
            return []
        }
        return [
            {
                ...common,
                type: PdfAnnotationSubtype.LINE,
                rect,
                linePoints: {
                    start: shape.start,
                    end: shape.end,
                },
            },
        ]
    }

    if (shape.type === 'polyline') {
        const rect = getBoundingRectFromPoints(shape.points, common.strokeWidth)
        if (!rect) {
            return []
        }

        return [
            {
                ...common,
                type: PdfAnnotationSubtype.POLYLINE,
                rect,
                vertices: shape.points,
            },
        ]
    }

    if (shape.type === 'polygon') {
        const rect = getBoundingRectFromPoints(shape.points, common.strokeWidth)
        if (!rect) {
            return []
        }

        return [
            {
                ...common,
                type: PdfAnnotationSubtype.POLYGON,
                rect,
                vertices: shape.points,
            },
        ]
    }

    return []
}

function buildInkAnnotation(params: {
    selector: InkSelector
    style: NativePdfAnnotationStyle
}): PdfAnnotationObject[] {
    const points = params.selector.strokes.flatMap((stroke) => stroke.points)
    const strokeWidth =
        params.style.strokeWidth ??
        params.selector.strokes.find((stroke) => stroke.width != null)?.width ??
        1
    const rect = getBoundingRectFromPoints(points, strokeWidth)
    if (!rect) {
        return []
    }

    return [
        {
            id: params.style.selectorId,
            created: new Date(),
            modified: new Date(),
            flags: PDF_PRINT_FLAGS,
            type: PdfAnnotationSubtype.INK,
            pageIndex: params.selector.pageIndex,
            rect,
            inkList: params.selector.strokes.map((stroke) => ({
                points: stroke.points,
            })),
            strokeColor: params.style.colorValue,
            opacity:
                params.style.opacity ??
                params.selector.opacity ??
                PDF_INK_OPACITY,
            strokeWidth,
            custom: {
                memexSelectorId: params.style.selectorId,
            },
        },
    ]
}

function buildPageObjectAnnotation(params: {
    selector: PageObjectSelector
    style: NativePdfAnnotationStyle
}): PdfAnnotationObject[] {
    const common = {
        id: params.style.selectorId,
        created: new Date(),
        modified: new Date(),
        flags: PDF_PRINT_FLAGS,
        pageIndex: params.selector.pageIndex,
        rect: params.selector.rect,
        rotation: params.selector.rotation,
        unrotatedRect: params.selector.unrotatedRect,
        contents: params.style.contents ?? '',
        custom: {
            memexSelectorId: params.style.selectorId,
        },
    }

    if (params.selector.objectType === 'sticky-note') {
        return [
            {
                ...common,
                type: PdfAnnotationSubtype.TEXT,
                strokeColor: params.style.colorValue,
                opacity: params.style.opacity ?? 1,
                name: PdfAnnotationName.Note,
            },
        ]
    }

    if (params.selector.objectType === 'stamp') {
        return [
            {
                ...common,
                type: PdfAnnotationSubtype.STAMP,
                name: PdfAnnotationName.Custom,
            },
        ]
    }

    return [
        {
            ...common,
            type: PdfAnnotationSubtype.FREETEXT,
            fontFamily: PdfStandardFont.Helvetica,
            fontSize: 12,
            color: 'transparent',
            backgroundColor: 'transparent',
            fontColor: params.style.colorValue,
            textAlign: PdfTextAlignment.Left,
            verticalAlign: PdfVerticalAlignment.Top,
            opacity: params.style.opacity ?? 1,
        },
    ]
}

export function selectorsToNativeAnnotations(params: {
    selectors: Selector[]
    style: NativePdfAnnotationStyle
}): PdfAnnotationObject[] {
    return params.selectors.flatMap((selector) => {
        if (isTextRegionSelector(selector)) {
            return buildTextMarkupAnnotations({
                textRegionSelector: selector,
                style: params.style,
            })
        }
        if (isPageShapeSelector(selector)) {
            return buildShapeAnnotation({
                selector,
                style: params.style,
            })
        }
        if (isInkSelector(selector)) {
            return buildInkAnnotation({
                selector,
                style: params.style,
            })
        }
        if (isPageObjectSelector(selector)) {
            return buildPageObjectAnnotation({
                selector,
                style: params.style,
            })
        }
        return []
    })
}

export function buildEmbedPdfHighlightAnnotationsFromMemexSelector(params: {
    selector: TextSelectorEntity
    colorValue: string
}): PdfHighlightAnnoObject[] {
    const annotations = selectorsToNativeAnnotations({
        selectors: getMemexSelectorDescriptors(params.selector),
        style: {
            selectorId: params.selector.id,
            colorValue: params.colorValue,
            annotationKind: 'highlight',
            contents: getMemexPdfTextSelectorQuote(params.selector),
        },
    })

    return annotations.filter(
        (annotation): annotation is PdfHighlightAnnoObject =>
            annotation.type === PdfAnnotationSubtype.HIGHLIGHT,
    )
}

export function buildEmbedPdfAnnotationsFromMemexSelector(params: {
    selector: SelectorEntity
    colorValue: string
}): PdfAnnotationObject[] {
    if (params.selector.selector_type === 'text_selector') {
        return selectorsToNativeAnnotations({
            selectors: getRenderablePdfSelectorDescriptors(params.selector),
            style: {
                selectorId: params.selector.id,
                colorValue: params.colorValue,
                annotationKind: getPdfTextSelectorMarkupType(params.selector),
                contents: getMemexPdfTextSelectorQuote(params.selector),
            },
        })
    }

    if (
        params.selector.selector_type !== 'image' &&
        params.selector.selector_type !== 'drawing'
    ) {
        return []
    }

    return selectorsToNativeAnnotations({
        selectors: getRenderablePdfSelectorDescriptors(params.selector),
        style: {
            selectorId: params.selector.id,
            colorValue: params.colorValue,
            contents:
                'description' in params.selector
                    ? params.selector.description
                    : undefined,
            strokeWidth:
                params.selector.selector_type === 'drawing'
                    ? params.selector.drawing.strokes.find(
                          (stroke) => stroke.width != null,
                      )?.width
                    : undefined,
            opacity:
                params.selector.selector_type === 'drawing'
                    ? params.selector.drawing.opacity
                    : undefined,
        },
    })
}

export function nativeAnnotationToSelectors(
    annotation: PdfAnnotationObject,
): Selector[] {
    const pageSelector: PageSelector = {
        type: 'PageSelector',
        index: annotation.pageIndex,
    }

    if (
        annotation.type === PdfAnnotationSubtype.HIGHLIGHT ||
        annotation.type === PdfAnnotationSubtype.UNDERLINE ||
        annotation.type === PdfAnnotationSubtype.STRIKEOUT ||
        annotation.type === PdfAnnotationSubtype.SQUIGGLY
    ) {
        return [
            ...(annotation.contents
                ? [
                      {
                          type: 'TextQuoteSelector',
                          exact: annotation.contents,
                      } satisfies TextQuoteSelector,
                  ]
                : []),
            pageSelector,
            {
                type: 'TextRegionSelector',
                regions: [
                    {
                        ...PDF_PAGE_COORDINATE_SYSTEM,
                        pageIndex: annotation.pageIndex,
                        rects: annotation.segmentRects,
                    },
                ],
            },
        ]
    }

    if (
        annotation.type === PdfAnnotationSubtype.SQUARE ||
        annotation.type === PdfAnnotationSubtype.CIRCLE
    ) {
        return [
            pageSelector,
            {
                type: 'PageShapeSelector',
                ...PDF_PAGE_COORDINATE_SYSTEM,
                pageIndex: annotation.pageIndex,
                opacity:
                    typeof annotation.opacity === 'number'
                        ? annotation.opacity
                        : undefined,
                shape: {
                    type:
                        annotation.type === PdfAnnotationSubtype.SQUARE
                            ? 'rectangle'
                            : 'ellipse',
                    rect: annotation.rect,
                    rotation: annotation.rotation,
                    unrotatedRect: annotation.unrotatedRect,
                },
            },
        ]
    }

    if (annotation.type === PdfAnnotationSubtype.LINE) {
        return [
            pageSelector,
            {
                type: 'PageShapeSelector',
                ...PDF_PAGE_COORDINATE_SYSTEM,
                pageIndex: annotation.pageIndex,
                opacity:
                    typeof annotation.opacity === 'number'
                        ? annotation.opacity
                        : undefined,
                shape: {
                    type: 'line',
                    start: annotation.linePoints.start,
                    end: annotation.linePoints.end,
                },
            },
        ]
    }

    if (
        annotation.type === PdfAnnotationSubtype.POLYLINE ||
        annotation.type === PdfAnnotationSubtype.POLYGON
    ) {
        return [
            pageSelector,
            {
                type: 'PageShapeSelector',
                ...PDF_PAGE_COORDINATE_SYSTEM,
                pageIndex: annotation.pageIndex,
                opacity:
                    typeof annotation.opacity === 'number'
                        ? annotation.opacity
                        : undefined,
                shape: {
                    type:
                        annotation.type === PdfAnnotationSubtype.POLYLINE
                            ? 'polyline'
                            : 'polygon',
                    points: annotation.vertices,
                },
            },
        ]
    }

    if (annotation.type === PdfAnnotationSubtype.INK) {
        const opacity =
            typeof annotation.opacity === 'number' && annotation.opacity < 1
                ? annotation.opacity
                : annotation.intent === 'InkHighlight'
                  ? PDF_INK_HIGHLIGHTER_OPACITY
                  : annotation.opacity
        return [
            pageSelector,
            {
                type: 'InkSelector',
                ...PDF_PAGE_COORDINATE_SYSTEM,
                pageIndex: annotation.pageIndex,
                opacity,
                strokes: annotation.inkList.map((stroke) => ({
                    points: stroke.points,
                    width: annotation.strokeWidth,
                })),
            },
        ]
    }

    if (
        annotation.type === PdfAnnotationSubtype.FREETEXT ||
        annotation.type === PdfAnnotationSubtype.TEXT ||
        annotation.type === PdfAnnotationSubtype.STAMP
    ) {
        return [
            pageSelector,
            {
                type: 'PageObjectSelector',
                ...PDF_PAGE_COORDINATE_SYSTEM,
                pageIndex: annotation.pageIndex,
                objectType:
                    annotation.type === PdfAnnotationSubtype.FREETEXT
                        ? 'free-text'
                        : annotation.type === PdfAnnotationSubtype.TEXT
                          ? 'sticky-note'
                          : 'stamp',
                rect: annotation.rect,
                rotation: annotation.rotation,
                unrotatedRect: annotation.unrotatedRect,
            },
        ]
    }

    return [pageSelector]
}

export function buildEmbedPdfHighlightAnnotationFromSearchResult(params: {
    selector: TextSelectorEntity
    colorValue: string
    result: SearchResult
}): PdfHighlightAnnoObject | null {
    const rect = getBoundingRect(params.result.rects)
    if (!rect) {
        return null
    }

    return {
        id: params.selector.id,
        created: new Date(params.selector.created_at ?? Date.now()),
        modified: new Date(params.selector.updated_at ?? Date.now()),
        flags: PDF_PRINT_FLAGS,
        type: PdfAnnotationSubtype.HIGHLIGHT,
        blendMode: PdfBlendMode.Multiply,
        strokeColor: params.colorValue,
        opacity: PDF_TEXT_MARKUP_OPACITY,
        pageIndex: params.result.pageIndex,
        rect,
        segmentRects: params.result.rects,
        contents: getMemexPdfTextSelectorQuote(params.selector),
        custom: {
            memexSelectorId: params.selector.id,
        },
    }
}
