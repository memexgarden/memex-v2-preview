import type { Effect } from 'effect'
import type {
    AnnotationEntity,
    DrawingSelectorEntity,
    SelectorEntity,
    TextChunkSelectorEntity,
    TextSelectorEntity,
} from '@app/common/features/page-interactions/types'
import type { HighlightElement } from '@/features/annotations/highlighter'
import type { Selector } from '@/features/annotations/types/api'
import type {
    HighlightHoverUser,
    HighlightUserBubbleContext,
} from '@/features/annotations/ui/highlight-user-bubbles'

export interface AnnotationBrowserServiceInterface {
    getPageUrl(): string | null
    hasViewerIntegration(): boolean
    canObservePageChanges(): boolean
    createPageMutationObserver(onChange: () => void): {
        observe(): void
        disconnect(): void
    }
    isHighlightVisiblyAnchored(highlight: HighlightElement): boolean
    openInNewTab(url: string): void
    createLiveHighlightReferenceRange(highlights: HighlightElement[]): Range
}

export interface AnnotationHighlightingServiceInterface {
    renderHighlights(
        selectors: Array<
            SelectorEntity & {
                colorValue: string
                hoverContext?: HighlightUserBubbleContext
                hoverUsers?: HighlightHoverUser[]
                existingHighlights?: HighlightElement[]
                isCurrent?: () => boolean
                onPostClick?: () => void
                onDrawingDragStart?: (selector: DrawingSelectorEntity) => void
                onDrawingMove?: (
                    selector: DrawingSelectorEntity,
                ) => Promise<void> | void
            }
        >,
    ): Effect.Effect<Map<string, HighlightElement[]>, unknown>
    renderOneHighlight(
        selector: TextSelectorEntity | TextChunkSelectorEntity,
        colorValue: string,
        options?: {
            descriptors?: Selector[]
            fallbackRange?: Range
            onPostClick?: () => void
        },
    ): Effect.Effect<HighlightElement[] | null, unknown>
    renderHighlightRange(
        selectorId: string,
        colorValue: string,
        range: Range,
        options?: {
            onPostClick?: () => void
        },
    ): HighlightElement[]
    styleHighlights(
        highlights: HighlightElement[],
        selectorId: string,
        colorValue: string,
    ): void
    createHighlightSelector(
        selection: Selection | Range,
        contentId: string,
        externalId: string,
        userId: string,
        color?: number,
    ): Promise<TextSelectorEntity | null>
    removeHighlights(highlights: HighlightElement[]): void
    setHighlightFocus(
        highlights: HighlightElement[],
        focus: boolean,
        colorValue?: string,
    ): void
    selectHighlight(
        highlights: HighlightElement[],
        colorValue?: string,
    ): DOMRect | null
    scrollToHighlights(highlights: HighlightElement[]): void
    refreshHighlightColor(
        highlights: HighlightElement[],
        colorValue: string,
    ): void
    applyColorToHighlight(highlight: HighlightElement, colorValue: string): void
    findHighlightsByContentId(
        selectorId: string,
        searchRoot?: ParentNode,
    ): HighlightElement[]
}
