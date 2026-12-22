import type { ResultCardShrinkMode } from "./result-card-types";
import type { ResultCardLogicState } from "./logic-state";
import type { ResultCardViewMode } from "./logic-state";
import { SearchResultEntity } from "../search-container/logic";
import { HeightStabilizedContent } from "./height-stabilized-content";
import { type ReactNode } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { ResultCardShellLogic } from "./result-card-shell-logic";

export const ResultCardHeightStabilizedBody = ({
  viewMode,
  logic,
  resolvedShrinkMode,
  isCompact,
  maxExpandedHeight,
  shouldUseFixedCollapsedHeight,
  isExpansionInteractive,
  shouldRenderMediaBeforeChildren,
  state,
  alignContentToStart,
  shouldAnchorMediaToBottom,
  shouldUseSocialMediaTopSpacing,
  wrapListContentColumn,
  entity,
  preserveTagsWhenShrunk,
  gateQuotedTweetExpansion,
  usesNestedRowMediaSlots,
  tagsElement,
  media,
  hasMedia,
  expandedCollapseFooter,
  contentShrinkFooter,
  renderedChildren,
}: {
  viewMode: ResultCardViewMode | undefined;
  logic: ResultCardShellLogic;
  resolvedShrinkMode: ResultCardShrinkMode;
  isCompact: boolean;
  maxExpandedHeight: string | undefined;
  shouldUseFixedCollapsedHeight: boolean;
  isExpansionInteractive: boolean;
  shouldRenderMediaBeforeChildren: boolean;
  state: ResultCardLogicState;
  alignContentToStart: boolean;
  shouldAnchorMediaToBottom: boolean;
  shouldUseSocialMediaTopSpacing: boolean;
  wrapListContentColumn: boolean;
  entity: SearchResultEntity;
  preserveTagsWhenShrunk: boolean;
  gateQuotedTweetExpansion: boolean;
  usesNestedRowMediaSlots: boolean;
  tagsElement: ReactNode | null;
  media: ReactNode;
  hasMedia: boolean;
  expandedCollapseFooter: ReactNode | null;
  contentShrinkFooter: ReactNode | null | undefined;
  renderedChildren: ReactNode;
}) => (
  <HeightStabilizedContent
    viewMode={viewMode}
    contentRef={(element) => logic.setContentElement(element)}
    textContentRef={(element) => logic.setTextContentElement(element)}
    shouldShrink={
      resolvedShrinkMode !== "text-body" &&
      resolvedShrinkMode !== "annotation-preview" &&
      isCompact
    }
    shouldScrollWithinCard={
      maxExpandedHeight != null && !isCompact && !shouldUseFixedCollapsedHeight
    }
    onTextClick={
      isExpansionInteractive
        ? (event) =>
            logic.handleTextClick(event, {
              canExpandCollapsedCard: isExpansionInteractive,
            })
        : undefined
    }
    renderMediaBeforeChildren={shouldRenderMediaBeforeChildren}
    shrunkTextHeight={state.shrunkTextHeight}
    alignContentToStart={alignContentToStart}
    anchorMediaToBottom={shouldAnchorMediaToBottom}
    hasMediaTopSpacing={shouldUseSocialMediaTopSpacing}
    wrapListContentColumn={wrapListContentColumn}
    reserveListActionSpace={entity.type !== "twitter"}
    preserveTagsWhenShrunk={preserveTagsWhenShrunk}
    usesNestedRowMediaSlots={
      viewMode === "list" &&
      (gateQuotedTweetExpansion || usesNestedRowMediaSlots)
    }
    tags={
      viewMode !== "list" &&
      tagsElement && (
        <div
          className={cn(
            "flex gap-1 py-2 w-full box-border [&_[data-result-card-tag-pill='true']]:h-6 [&_[data-result-card-tag-pill='true']]:whitespace-nowrap [&_[data-result-card-tag-pill='true']]:gap-0.5 [&_[data-result-card-tag-pill='true']_svg]:w-3 [&_[data-result-card-tag-pill='true']_svg]:h-3",
          )}
        >
          {tagsElement}
        </div>
      )
    }
    media={media}
    mediaFooter={
      hasMedia && viewMode !== "list"
        ? (expandedCollapseFooter ?? contentShrinkFooter)
        : undefined
    }
    overlayFooter={
      !hasMedia || viewMode === "list"
        ? (expandedCollapseFooter ?? contentShrinkFooter)
        : undefined
    }
  >
    {renderedChildren}
  </HeightStabilizedContent>
);
