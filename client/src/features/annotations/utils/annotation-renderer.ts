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
} from "@/features/annotations/utils/highlighter";
import type {
  PageSelector,
  Selector,
  TextPositionSelector,
  TextQuoteSelector,
} from "@/features/annotations/utils/selector-types";
import { mapUserTextSelectorContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type { UIServicesDeps } from "@/features/core/live/services/content-script/types";
import {
  getCurrentViewerAnnotationIntegration,
  type ViewerAnnotationIntegration,
} from "@/features/core/utils/viewer-annotation-integration";
import { getHighlightRadius, isDOMRange } from "./geometry";
import { bindDrawingDragHandlers } from "../utils/drawing-drag";
import type {
  DrawingMoveHandler,
  HighlightRenderInput,
  LoadHighlightUserBubbles,
} from "../services/types";
import { renderDrawingPath } from "./drawing-path";
import {
  getDrawingSelectorDescriptors,
  getImageSelectorDescriptors,
} from "./selector-descriptors";
import { HighlightUserBubbles } from "./highlight-user-bubbles";

export class AnnotationRenderer {
  private readonly userBubbles: HighlightUserBubbles;

  constructor(
    private readonly renderDeps: Pick<UIServicesDeps, "document"> & {
      logger: LoggerServiceInterface;
    },
    private readonly highlighter: Highlighter,
    private readonly styleHighlights: (
      highlights: HighlightElement[],
      selectorId: string,
      colorValue: string,
    ) => void,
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
    selectors: HighlightRenderInput[],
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
          const highlights = yield* this.renderOneImageHighlight(
            selector as ImageSelectorEntity,
            selector.colorValue,
            { onPostClick: selector.onPostClick },
          );
          if (highlights) {
            yield* this.userBubbles.bind(
              highlights,
              selector.hoverUsers,
              selector.hoverContext,
            );
            renderedHighlights.set(selector.id, highlights);
          }
        } else if (selector.selector_type === "drawing") {
          const highlights = yield* this.renderOneDrawingHighlight(
            selector as DrawingSelectorEntity,
            selector.colorValue,
            {
              onPostClick: selector.onPostClick,
              onDrawingDragStart: selector.onDrawingDragStart,
              onDrawingMove: selector.onDrawingMove,
            },
          );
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

  private renderOneDrawingHighlight(
    selector: DrawingSelectorEntity,
    colorValue: string,
    options: {
      onPostClick?: () => void;
      onDrawingDragStart?: (selector: DrawingSelectorEntity) => void;
      onDrawingMove?: DrawingMoveHandler;
    } = {},
  ): Effect.Effect<HighlightElement[] | null> {
    return Effect.gen({ self: this }, function* () {
      const descriptors = getDrawingSelectorDescriptors(selector);
      const pageSelector = descriptors?.find(
        (descriptor): descriptor is PageSelector =>
          descriptor.type === "PageSelector",
      );
      const viewerIntegration = this.resolveViewerAnnotationIntegration();
      if (!descriptors || !pageSelector || !viewerIntegration) {
        return null;
      }
      const shape = yield* this.anchorShape(viewerIntegration, descriptors);
      if (!shape) return null;
      const pageView = yield* Effect.tryPromise({
        try: async () =>
          viewerIntegration.resolvePdfPageView?.({
            pageIndex: pageSelector.index,
          }),
        catch: (error) => error,
      });
      if (!pageView) return null;

      return yield* Effect.try({
        try: () => {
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
          if (!highlights) return null;
          this.styleHighlights(highlights, selector.id, colorValue);
          this.bindHighlightClickHandlers(highlights, options.onPostClick);
          return highlights;
        },
        catch: (error) => error,
      });
    }).pipe(this.logAnchorFailure(selector));
  }

  private renderOneImageHighlight(
    selector: ImageSelectorEntity,
    colorValue: string,
    options: {
      onPostClick?: () => void;
    } = {},
  ): Effect.Effect<HighlightElement[] | null> {
    return Effect.gen({ self: this }, function* () {
      const descriptors = getImageSelectorDescriptors(selector);
      const viewerIntegration = this.resolveViewerAnnotationIntegration();
      if (!descriptors || !viewerIntegration) {
        return null;
      }
      const shape = yield* this.anchorShape(viewerIntegration, descriptors);
      if (!shape) return null;

      return yield* Effect.try({
        try: () => {
          const highlights = this.highlighter.highlightShape(shape, {
            useShapeBoundsAsBorderBox: true,
          });
          highlights.forEach((highlight) => {
            highlight.classList.add("memex-image-highlight");
            highlight.style.borderRadius = getHighlightRadius();
          });
          this.styleHighlights(highlights, selector.id, colorValue);
          this.bindHighlightClickHandlers(highlights, options.onPostClick);
          return highlights;
        },
        catch: (error) => error,
      });
    }).pipe(this.logAnchorFailure(selector));
  }

  /** Finds the shape of a selector. Null when the selector is on text. */
  private anchorShape(
    viewerIntegration: ViewerAnnotationIntegration,
    selectors: Selector[],
  ) {
    return Effect.gen({ self: this }, function* () {
      const defaultRoot = this.renderDeps.document.body;
      const root =
        viewerIntegration.resolveRoot?.({ defaultRoot }) ?? defaultRoot;
      const anchor = yield* Effect.tryPromise({
        try: () => viewerIntegration.anchor({ root, selectors }),
        catch: (error) => error,
      });
      return isDOMRange(anchor, root.ownerDocument) ? null : anchor;
    });
  }

  private logAnchorFailure({
    id: selectorId,
    selector_type: selectorType,
  }: ImageSelectorEntity | DrawingSelectorEntity) {
    return Effect.catch((error: unknown) =>
      Effect.sync(() => {
        this.renderDeps.logger.error("Failed to anchor shape selector", {
          selectorId,
          selectorType,
          error,
        });
        return null;
      }),
    );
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
            try: () => import("@/features/annotations/utils/html"),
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

  createHighlightSelector(
    selection: Selection | Range,
    contentId: string,
    externalId: string,
    userId: string,
    color: number = 1,
  ): Effect.Effect<TextSelectorEntity | null, unknown> {
    return Effect.gen({ self: this }, function* () {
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

      const selectedRange = range;
      const descriptors = yield* Effect.tryPromise({
        try: async () =>
          viewerIntegration
            ? viewerIntegration.describe({
                root: anchoringRoot,
                range: selectedRange,
              })
            : (await import("@/features/annotations/utils/html")).describe(
                anchoringRoot,
                selectedRange,
              ),
        catch: (error) => error,
      });

      const quoteSelector = descriptors.find(
        (d) => d.type === "TextQuoteSelector",
      ) as TextQuoteSelector | undefined;
      const positionSelector = descriptors.find(
        (d) => d.type === "TextPositionSelector",
      ) as TextPositionSelector | undefined;
      const pageSelector = descriptors.find(
        (d) => d.type === "PageSelector",
      ) as PageSelector | undefined;

      if (!quoteSelector) {
        return null;
      }

      const selectorId = yield* Effect.tryPromise({
        try: () =>
          mapUserTextSelectorContentIdDeterministic({
            externalId,
            quote: quoteSelector.exact,
            prefix: quoteSelector.prefix,
            suffix: quoteSelector.suffix,
            pageNumber:
              pageSelector?.index != null ? pageSelector.index + 1 : undefined,
            start: positionSelector?.start,
            end: positionSelector?.end,
          }),
        catch: (error) => error,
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
    });
  }
}
