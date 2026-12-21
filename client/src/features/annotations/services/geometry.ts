import type { DrawingSelectorEntity } from '@app/common/features/page-interactions/types'
import type { ShapeSelector } from '@/features/annotations/types/api'

export { getHighlightRadius } from './highlight-radius'

export function getMovedDrawingSelector(params: {
    selector: DrawingSelectorEntity
    deltaPdfX: number
    deltaPdfY: number
}): DrawingSelectorEntity {
    const rawSelectors = params.selector.position?.['selectors']
    const movedSelectors = Array.isArray(rawSelectors)
        ? rawSelectors.map((descriptor) => {
              if (
                  descriptor != null &&
                  typeof descriptor === 'object' &&
                  'type' in descriptor &&
                  descriptor.type === 'ShapeSelector'
              ) {
                  const shapeSelector = descriptor as ShapeSelector
                  if (shapeSelector.shape.type === 'rect') {
                      return {
                          ...shapeSelector,
                          shape: {
                              ...shapeSelector.shape,
                              left: shapeSelector.shape.left + params.deltaPdfX,
                              right:
                                  shapeSelector.shape.right + params.deltaPdfX,
                              top: shapeSelector.shape.top + params.deltaPdfY,
                              bottom:
                                  shapeSelector.shape.bottom + params.deltaPdfY,
                          },
                      } satisfies ShapeSelector
                  }
              }
              return descriptor
          })
        : rawSelectors

    return {
        ...params.selector,
        drawing: {
            ...params.selector.drawing,
            strokes: params.selector.drawing.strokes.map((stroke) => ({
                ...stroke,
                points: stroke.points.map((point) => ({
                    x: point.x + params.deltaPdfX,
                    y: point.y + params.deltaPdfY,
                })),
            })),
        },
        position: {
            ...(params.selector.position ?? {}),
            ...(Array.isArray(movedSelectors)
                ? { selectors: movedSelectors }
                : {}),
        },
        updated_at: Date.now(),
    }
}

export function isDOMRange(
    value: unknown,
    ownerDocument: Document,
): value is Range {
    const ownerRange = ownerDocument.defaultView?.Range
    return (
        value instanceof Range ||
        (ownerRange != null && value instanceof ownerRange)
    )
}
