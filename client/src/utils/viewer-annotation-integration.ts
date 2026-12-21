import type { SelectorEntity } from '@app/common/features/page-interactions/types'
import type {
    HighlightElement,
    HighlightHoverUser,
    HighlightUserBubbleContext,
    PDFPageView,
    Selector,
    ShapeAnchor,
} from '@/features/annotations/types'

export type ViewerRenderSelectorResult =
    | {
          status: 'rendered'
          highlights: HighlightElement[]
      }
    | {
          status: 'pending'
      }
    | {
          status: 'not-applicable'
      }

export interface ViewerAnnotationIntegration {
    viewerKey: string
    resolveRoot?(params: { defaultRoot: HTMLElement }): HTMLElement
    anchor(params: {
        root: HTMLElement
        selectors: Selector[]
    }): Promise<Range | ShapeAnchor>
    describe(params: { root: HTMLElement; range: Range }): Promise<Selector[]>
    renderSelector?(params: {
        selector: SelectorEntity & {
            colorValue: string
            hoverContext?: HighlightUserBubbleContext
            hoverUsers?: HighlightHoverUser[]
            onPostClick?: () => void
        }
    }):
        | Promise<ViewerRenderSelectorResult | null>
        | ViewerRenderSelectorResult
        | null
    resolvePdfPageView?(params: {
        pageIndex: number
    }): PDFPageView | null | Promise<PDFPageView | null>
}

let currentViewerAnnotationIntegration: ViewerAnnotationIntegration | null =
    null

export function registerViewerAnnotationIntegration(
    integration: ViewerAnnotationIntegration,
): void {
    currentViewerAnnotationIntegration = integration
}

export function unregisterViewerAnnotationIntegration(
    integration: ViewerAnnotationIntegration,
): void {
    if (currentViewerAnnotationIntegration === integration) {
        currentViewerAnnotationIntegration = null
    }
}

export function getCurrentViewerAnnotationIntegration(): ViewerAnnotationIntegration | null {
    return currentViewerAnnotationIntegration
}
