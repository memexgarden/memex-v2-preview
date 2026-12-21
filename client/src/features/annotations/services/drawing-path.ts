import type { DrawingSelectorEntity } from '@app/common/features/page-interactions/types'
import type { HighlightElement } from '@/features/annotations/highlighter'
import type { PDFPageView } from '@/features/annotations/types/pdfjs'

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

export type DrawingMoveHandler = (
    selector: DrawingSelectorEntity,
) => Promise<void> | void

export function renderDrawingPath(params: {
    document: Document
    pageView: PDFPageView
    selector: DrawingSelectorEntity
    colorValue: string
    onDrawingMove?: DrawingMoveHandler
    onDrawingDragStart?: (selector: DrawingSelectorEntity) => void
    onPostClick?: () => void
    bindDrawingDragHandlers: (dragParams: {
        highlightEl: HighlightElement
        pageView: PDFPageView
        selector: DrawingSelectorEntity
        onDrawingMove?: DrawingMoveHandler
        onDrawingDragStart?: (selector: DrawingSelectorEntity) => void
        onPostClick?: () => void
    }) => void
}): HighlightElement[] | null {
    const renderedStrokes = params.selector.drawing.strokes
        .map((stroke) => ({
            width: stroke.width ?? 4,
            points: stroke.points
                .filter(
                    (point) =>
                        Number.isFinite(point.x) && Number.isFinite(point.y),
                )
                .map((point) => {
                    const [x, y] =
                        params.pageView.viewport.convertToViewportPoint(
                            point.x,
                            point.y,
                        )
                    return { x, y }
                }),
        }))
        .filter((stroke) => stroke.points.length >= 2)

    const allPoints = renderedStrokes.flatMap((stroke) => stroke.points)
    if (allPoints.length < 2) {
        return null
    }

    const maxStrokeWidth = Math.max(
        ...renderedStrokes.map((stroke) => stroke.width),
    )
    const padding = Math.max(10, maxStrokeWidth * 2)
    const minX = Math.min(...allPoints.map((point) => point.x))
    const minY = Math.min(...allPoints.map((point) => point.y))
    const maxX = Math.max(...allPoints.map((point) => point.x))
    const maxY = Math.max(...allPoints.map((point) => point.y))
    const left = minX - padding
    const top = minY - padding
    const width = maxX - minX + padding * 2
    const height = maxY - minY + padding * 2

    const highlightEl = params.document.createElement(
        'memex-highlight',
    ) as HighlightElement
    highlightEl.className = 'memex-drawing-highlight'
    highlightEl.style.position = 'absolute'
    highlightEl.style.left = `${left}px`
    highlightEl.style.top = `${top}px`
    highlightEl.style.width = `${width}px`
    highlightEl.style.height = `${height}px`
    highlightEl.style.pointerEvents = 'auto'
    highlightEl.style.cursor = 'pointer'
    highlightEl.style.zIndex = '6'

    const svg = params.document.createElementNS(SVG_NAMESPACE, 'svg')
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
    svg.setAttribute('preserveAspectRatio', 'none')
    svg.style.position = 'absolute'
    svg.style.inset = '0'
    svg.style.overflow = 'visible'
    svg.style.pointerEvents = 'none'

    for (const stroke of renderedStrokes) {
        const path = params.document.createElementNS(SVG_NAMESPACE, 'path')
        path.setAttribute(
            'd',
            stroke.points
                .map(
                    (point, index) =>
                        `${index === 0 ? 'M' : 'L'} ${point.x - left} ${point.y - top}`,
                )
                .join(' '),
        )
        path.setAttribute('fill', 'none')
        path.setAttribute('stroke', params.colorValue)
        path.setAttribute('stroke-linecap', 'round')
        path.setAttribute('stroke-linejoin', 'round')
        path.setAttribute('stroke-width', `${stroke.width}`)
        path.setAttribute('vector-effect', 'non-scaling-stroke')
        svg.append(path)
    }

    if (!svg.childElementCount) {
        return null
    }

    highlightEl.append(svg)
    params.pageView.div.append(highlightEl)
    params.bindDrawingDragHandlers({
        highlightEl,
        pageView: params.pageView,
        selector: params.selector,
        onDrawingMove: params.onDrawingMove,
        onDrawingDragStart: params.onDrawingDragStart,
        onPostClick: params.onPostClick,
    })

    return [highlightEl]
}
