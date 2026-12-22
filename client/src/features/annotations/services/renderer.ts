import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  DrawingSelectorEntity,
  ImageSelectorEntity,
  TextChunkSelectorEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import type {
  Highlighter,
  HighlightElement,
} from "@/features/annotations/highlighter";
import type {
  PageSelector,
  Selector,
  TextPositionSelector,
  TextQuoteSelector,
} from "@/features/annotations/types/api";
import { mapUserTextSelectorContentIdDeterministic } from "@app/common/features/page-interactions/id-policy";
import type { UIServicesDeps } from "@/services/content-script/types";
import { getCurrentViewerAnnotationIntegration } from "@/utils/viewer-annotation-integration";
import { getHighlightRadius, isDOMRange } from "./geometry";
import { bindDrawingDragHandlers } from "../utils/drawing-drag";
import type { AnnotationHighlightingServiceInterface } from "./types";
import { renderDrawingPath, type DrawingMoveHandler } from "./drawing-path";
import {
  getDrawingSelectorDescriptors,
  getImageSelectorDescriptors,
} from "./selector-descriptors";
import {
  HighlightUserBubbles,
  type LoadHighlightUserBubbles,
} from "./highlight-user-bubbles";
export type { LoadHighlightUserBubbles } from "./highlight-user-bubbles";

export class AnnotationRenderer {
  private readonly userBubbles: HighlightUserBubbles;

  constructor(
    private readonly renderDeps: Pick<UIServicesDeps, "document"> & {
      logger: LoggerServiceInterface;
    },
    private readonly highlighter: Highlighter,
    private readonly styleHighlights: AnnotationHighlightingServiceInterface["styleHighlights"],
    private readonly bindHighlightClickHandlers: (
      highlights: HighlightElement[],
      onPostClick?: () => void,
    ) => void,
    loadUserBubbles?: LoadHighlightUserBubbles,
  ) {
    this.userBubbles = new HighlightUserBubbles(loadUserBubbles);
  }

  unmountBubbleList(bubbleList: HTMLElement) {
    this.userBubbles.unmountBubbleList(bubbleList);
  }

  private isMemexViewerDocument(): boolean {
    return (
      (this.renderDeps.document.body?.dataset.memexViewerDocumentType?.length ??
        0) > 0
    );
  }

  private resolveViewerAnnotationIntegration() {
    return getCurrentViewerAnnotationIntegration();
  }

  renderHighlights(
    selectors: Parameters<
      AnnotationHighlightingServiceInterface["renderHighlights"]
    >[0],
  ): Effect.Effect<Map<string, HighlightElement[]>, unknown> {
    return Effect.gen({ self: this }, function* () {
      const renderedHighlights = new Map<string, HighlightElement[]>();
      const viewerIntegration = this.resolveViewerAnnotationIntegration();
      const renderViewerSelector = viewerIntegration?.renderSelector;
      for (const selector of selectors) {
        if (selector.isCurrent?.() === false) continue;
        if (selector.existingHighlights) {
          yield* this.userBubbles.bind(
            selector.existingHighlights,
            selector.hoverUsers,
            selector.hoverContext,
            selector.isCurrent,
          );
          continue;
        }
        const viewerRenderResult = renderViewerSelector
          ? yield* Effect.tryPromise({
              try: () => Promise.resolve(renderViewerSelector({ selector })),
              catch: (error) => error,
            })
          : undefined;
        if (viewerRenderResult?.status === "rendered") {
          yield* this.userBubbles.bind(
            viewerRenderResult.highlights,
            selector.hoverUsers,
            selector.hoverContext,
          );
          renderedHighlights.set(selector.id, viewerRenderResult.highlights);
          continue;
        }
        if (viewerRenderResult?.status === "pending") {
          continue;
        }

        if (
          selector.selector_type === "text_selector" ||
          selector.selector_type === "text_chunk"
        ) {
          const highlights = yield* this.renderOneHighlight(
            selector as TextSelectorEntity | TextChunkSelectorEntity,
            selector.colorValue,
            {
              onPostClick: selector.onPostClick,
              isCurrent: selector.isCurrent,
            },
          );
          if (highlights) {
            yield* this.userBubbles.bind(
              highlights,
              selector.hoverUsers,
              selector.hoverContext,
              selector.isCurrent,
            );
            renderedHighlights.set(selector.id, highlights);
          }
        } else if (selector.selector_type === "image") {
          const highlights = yield* Effect.tryPromise({
            try: () =>
              this.renderOneImageHighlight(
                selector as ImageSelectorEntity,
                selector.colorValue,
                { onPostClick: selector.onPostClick },
              ),
            catch: (error) => error,
          });
          if (highlights) {
            yield* this.userBubbles.bind(
              highlights,
              selector.hoverUsers,
              selector.hoverContext,
            );
            renderedHighlights.set(selector.id, highlights);
          }
        } else if (selector.selector_type === "drawing") {
          const highlights = yield* Effect.tryPromise({
            try: () =>
              this.renderOneDrawingHighlight(
                selector as DrawingSelectorEntity,
                selector.colorValue,
                {
                  onPostClick: selector.onPostClick,
                  onDrawingDragStart: selector.onDrawingDragStart,
                  onDrawingMove: selector.onDrawingMove,
                },
              ),
            catch: (error) => error,
          });
          if (highlights) {
            yield* this.userBubbles.bind(
              highlights,
              selector.hoverUsers,
              selector.hoverContext,
            );
            renderedHighlights.set(selector.id, highlights);
          }
        }
      }

      return renderedHighlights;
    });
  }

  private async renderOneDrawingHighlight(
    selector: DrawingSelectorEntity,
    colorValue: string,
    options: {
      onPostClick?: () => void;
      onDrawingDragStart?: (selector: DrawingSelectorEntity) => void;
      onDrawingMove?: DrawingMoveHandler;
    } = {},
  ): Promise<HighlightElement[] | null> {
    const descriptors = getDrawingSelectorDescriptors(selector);
    if (!descriptors) {
      return null;
    }

    const pageSelector = descriptors.find(
      (descriptor): descriptor is PageSelector =>
        descriptor.type === "PageSelector",
    );
    if (!pageSelector) {
      return null;
    }

    const root = this.renderDeps.document.body;
    const viewerIntegration = this.resolveViewerAnnotationIntegration();
    if (!viewerIntegration) {
      return null;
    }
    const anchoringRoot =
      viewerIntegration.resolveRoot?.({ defaultRoot: root }) ?? root;

    try {
      const anchor = await viewerIntegration.anchor({
        root: anchoringRoot,
        selectors: descriptors,
      });
      if (isDOMRange(anchor, anchoringRoot.ownerDocument)) {
        return null;
      }
      const pageView = await viewerIntegration.resolvePdfPageView?.({
        pageIndex: pageSelector.index,
      });
      if (!pageView) {
        return null;
      }
      const highlights = renderDrawingPath({
        document: this.renderDeps.document,
        pageView,
        selector,
        colorValue,
        onDrawingMove: options.onDrawingMove,
        onDrawingDragStart: options.onDrawingDragStart,
        onPostClick: options.onPostClick,
        bindDrawingDragHandlers: (dragParams) =>
          bindDrawingDragHandlers({
            ...dragParams,
            logger: this.renderDeps.logger,
          }),
      });
      if (!highlights) {
        return null;
      }
      this.styleHighlights(highlights, selector.id, colorValue);
      this.bindHighlightClickHandlers(highlights, options.onPostClick);
      return highlights;
    } catch (error) {
      this.renderDeps.logger.error("Failed to anchor drawing selector", {
        selectorId: selector.id,
        error,
      });
      return null;
    }
  }

  private async renderOneImageHighlight(
    selector: ImageSelectorEntity,
    colorValue: string,
    options: {
      onPostClick?: () => void;
    } = {},
  ): Promise<HighlightElement[] | null> {
    const descriptors = getImageSelectorDescriptors(selector);
    if (!descriptors) {
      return null;
    }

    const root = this.renderDeps.document.body;
    const viewerIntegration = this.resolveViewerAnnotationIntegration();
    if (!viewerIntegration) {
      return null;
    }
    const anchoringRoot =
      viewerIntegration.resolveRoot?.({ defaultRoot: root }) ?? root;

    try {
      const anchor = await viewerIntegration.anchor({
        root: anchoringRoot,
        selectors: descriptors,
      });
      if (isDOMRange(anchor, anchoringRoot.ownerDocument)) {
        return null;
      }
      const highlights = this.highlighter.highlightShape(anchor, {
        useShapeBoundsAsBorderBox: true,
      });
      highlights.forEach((highlight) => {
        highlight.classList.add("memex-image-highlight");
        highlight.style.borderRadius = getHighlightRadius();
      });
      this.styleHighlights(highlights, selector.id, colorValue);
      this.bindHighlightClickHandlers(highlights, options.onPostClick);
      return highlights;
    } catch (error) {
      this.renderDeps.logger.error("Failed to anchor image selector", {
        selectorId: selector.id,
        error,
      });
      return null;
    }
  }

  renderOneHighlight(
    selector: TextSelectorEntity | TextChunkSelectorEntity,
    colorValue: string,
    options: {
      descriptors?: Selector[];
      fallbackRange?: Range;
      isCurrent?: () => boolean;
      onPostClick?: () => void;
    } = {},
  ): Effect.Effect<HighlightElement[] | null> {
    return Effect.gen({ self: this }, function* () {
      const root = this.renderDeps.document.body;
      const viewerIntegration = this.resolveViewerAnnotationIntegration();
      const anchoringRoot =
        viewerIntegration?.resolveRoot?.({ defaultRoot: root }) ?? root;

      let descriptors = options.descriptors;
      if (!descriptors) {
        const prefix = "prefix" in selector ? selector.prefix || "" : "";
        const suffix = "suffix" in selector ? selector.suffix || "" : "";
        const start = "start" in selector ? selector.start : undefined;
        const end = "end" in selector ? selector.end : undefined;
        const pageNumber =
          "page_number" in selector ? selector.page_number : undefined;

        descriptors = [
          {
            type: "TextQuoteSelector",
            exact: selector.quote,
            prefix,
            suffix,
          },
        ];
        if (start !== undefined && end !== undefined) {
          descriptors.push({
            type: "TextPositionSelector",
            start,
            end,
          });
        }
        if (
          viewerIntegration?.viewerKey === "pdf" &&
          pageNumber != null &&
          Number.isInteger(pageNumber) &&
          pageNumber > 0
        ) {
          descriptors.push({
            type: "PageSelector",
            index: pageNumber - 1,
            label: `${pageNumber}`,
          });
        }
      }

      if (this.isMemexViewerDocument() && !viewerIntegration) {
        return null;
      }

      const targetDescriptors = descriptors;
      const range = viewerIntegration
        ? yield* Effect.tryPromise({
            try: () =>
              viewerIntegration.anchor({
                root: anchoringRoot,
                selectors: targetDescriptors,
              }),
            catch: (error) => error,
          })
        : yield* Effect.tryPromise({
            try: () => import("@/features/annotations/anchoring/html"),
            catch: (error) => error,
          }).pipe(
            Effect.flatMap((htmlAnchoring) =>
              Effect.tryPromise({
                try: () =>
                  htmlAnchoring.anchor(anchoringRoot, targetDescriptors),
                catch: (error) => error,
              }),
            ),
          );
      if (
        options.isCurrent?.() === false ||
        !isDOMRange(range, anchoringRoot.ownerDocument)
      ) {
        return null;
      }
      return yield* Effect.try({
        try: () => {
          const highlights = this.highlighter.highlightRange(range);
          this.styleHighlights(highlights, selector.id, colorValue);
          this.bindHighlightClickHandlers(highlights, options.onPostClick);
          return highlights;
        },
        catch: (error) => error,
      });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          this.renderDeps.logger.error("Failed to anchor selector", {
            selectorId: selector.id,
            error,
          });
          if (!options.fallbackRange) {
            return null;
          }
          const highlights = this.highlighter.highlightRange(
            options.fallbackRange,
          );
          this.styleHighlights(highlights, selector.id, colorValue);
          this.bindHighlightClickHandlers(highlights, options.onPostClick);
          return highlights;
        }),
      ),
    );
  }

  async createHighlightSelector(
    selection: Selection | Range,
    contentId: string,
    externalId: string,
    userId: string,
    color: number = 1,
  ): Promise<TextSelectorEntity | null> {
    let range: Range | null = null;
    if (selection instanceof Selection) {
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        return null;
      }
      range = selection.getRangeAt(0);
    } else {
      range = selection;
    }

    if (!range || range.collapsed) {
      return null;
    }

    const root = this.renderDeps.document.body;
    const viewerIntegration = this.resolveViewerAnnotationIntegration();
    const anchoringRoot =
      viewerIntegration?.resolveRoot?.({ defaultRoot: root }) ?? root;
    if (this.isMemexViewerDocument() && !viewerIntegration) {
      return null;
    }

    const descriptors = viewerIntegration
      ? await viewerIntegration.describe({ root: anchoringRoot, range })
      : (await import("@/features/annotations/anchoring/html")).describe(
          anchoringRoot,
          range,
        );

    const quoteSelector = descriptors.find(
      (d) => d.type === "TextQuoteSelector",
    ) as TextQuoteSelector | undefined;
    const positionSelector = descriptors.find(
      (d) => d.type === "TextPositionSelector",
    ) as TextPositionSelector | undefined;
    const pageSelector = descriptors.find((d) => d.type === "PageSelector") as
      PageSelector | undefined;

    if (!quoteSelector) {
      return null;
    }

    const selectorId = await mapUserTextSelectorContentIdDeterministic({
      externalId,
      quote: quoteSelector.exact,
      prefix: quoteSelector.prefix,
      suffix: quoteSelector.suffix,
      pageNumber:
        pageSelector?.index != null ? pageSelector.index + 1 : undefined,
      start: positionSelector?.start,
      end: positionSelector?.end,
    });

    const selector: TextSelectorEntity & { unsaved: true } = {
      id: selectorId,
      target_id: contentId,
      type: "selector",
      selector_type: "text_selector",
      external_id: externalId,
      quote: quoteSelector.exact,
      prefix: quoteSelector.prefix,
      suffix: quoteSelector.suffix,
      start: positionSelector?.start ?? undefined,
      end: positionSelector?.end ?? undefined,
      page_number:
        pageSelector?.index != null ? pageSelector.index + 1 : undefined,
      color: color ?? 1,
      created_at: Date.now(),
      updated_at: Date.now(),
      unsaved: true,
    };

    return selector;
  }
}
