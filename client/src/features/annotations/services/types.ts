import type { Effect } from "effect";
import type {
  AnnotationEntity,
  DrawingSelectorEntity,
  SelectorEntity,
  TextChunkSelectorEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { HighlightElement } from "@/features/annotations/utils/highlighter";
import type { Selector } from "@/features/annotations/utils/selector-types";
import type {
  HighlightHoverUser,
  HighlightUserBubbleContext,
  HighlightUserBubblesMountParams,
} from "@/features/annotations/types";

export interface AnnotationBrowserServiceInterface {
  getPageUrl(): string | null;
  hasViewerIntegration(): boolean;
  canObservePageChanges(): boolean;
  createPageMutationObserver(onChange: () => void): {
    observe(): void;
    disconnect(): void;
  };
  isHighlightVisiblyAnchored(highlight: HighlightElement): boolean;
  openInNewTab(url: string): void;
  createLiveHighlightReferenceRange(highlights: HighlightElement[]): Range;
}

/**
 * Loads the module that mounts the avatars of a shared highlight's authors.
 * A runtime without it renders highlights without avatars and never bundles
 * the avatar UI.
 */
export type LoadHighlightUserBubbles = () => Promise<{
  mountHighlightUserBubbles(
    params: HighlightUserBubblesMountParams,
  ): () => void;
}>;

export type DrawingMoveHandler = (
  selector: DrawingSelectorEntity,
) => Promise<void> | void;

export type HighlightRenderInput = SelectorEntity & {
  colorValue: string;
  hoverContext?: HighlightUserBubbleContext;
  hoverUsers?: HighlightHoverUser[];
  existingHighlights?: HighlightElement[];
  isCurrent?: () => boolean;
  onPostClick?: () => void;
  onDrawingDragStart?: (selector: DrawingSelectorEntity) => void;
  onDrawingMove?: DrawingMoveHandler;
};

/** The part that finds text and makes highlights. It loads on the first use. */
export interface AnnotationHighlightingServiceInterface {
  renderHighlights(
    selectors: HighlightRenderInput[],
  ): Effect.Effect<Map<string, HighlightElement[]>, unknown>;
  renderOneHighlight(
    selector: TextSelectorEntity | TextChunkSelectorEntity,
    colorValue: string,
    options?: {
      descriptors?: Selector[];
      fallbackRange?: Range;
      onPostClick?: () => void;
    },
  ): Effect.Effect<HighlightElement[] | null, unknown>;
  createHighlightSelector(
    selection: Selection | Range,
    contentId: string,
    externalId: string,
    userId: string,
    color?: number,
  ): Effect.Effect<TextSelectorEntity | null, unknown>;
}

export interface AnnotationsServiceInterface extends AnnotationHighlightingServiceInterface {
  renderHighlightRange(
    selectorId: string,
    colorValue: string,
    range: Range,
    options?: {
      onPostClick?: () => void;
    },
  ): HighlightElement[];
  styleHighlights(
    highlights: HighlightElement[],
    selectorId: string,
    colorValue: string,
  ): void;
  removeHighlights(highlights: HighlightElement[]): void;
  setHighlightFocus(
    highlights: HighlightElement[],
    focus: boolean,
    colorValue?: string,
  ): void;
  selectHighlight(
    highlights: HighlightElement[],
    colorValue?: string,
  ): DOMRect | null;
  scrollToHighlights(highlights: HighlightElement[]): void;
  refreshHighlightColor(
    highlights: HighlightElement[],
    colorValue: string,
  ): void;
  applyColorToHighlight(highlight: HighlightElement, colorValue: string): void;
  findHighlightsByContentId(
    selectorId: string,
    searchRoot?: ParentNode,
  ): HighlightElement[];
}
