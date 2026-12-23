import type { ResultCardShrinkMode } from "./result-card-types";
import type { ResultCardLogicState } from "./logic-state";
import type { ResultCardViewMode } from "./logic-state";
import { SearchResultEntity } from "../search-container/logic";
import { type ReactNode } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Button } from "@/features/core/ui/coss/button";
import { ResultCardShellLogic } from "./result-card-shell-logic";

export const ResultCardExpandedCollapseFooter = ({
  shouldRenderExpandedMetadataFooter,
  logic,
  expandedMetadataFooter,
  viewMode,
}: {
  shouldRenderExpandedMetadataFooter: boolean;
  logic: ResultCardShellLogic;
  expandedMetadataFooter: ReactNode | null;
  viewMode: ResultCardViewMode | undefined;
}) =>
  shouldRenderExpandedMetadataFooter ? (
    <Button
      variant="ghost"
      render={<div />}
      data-testid="expanded-collapse-footer"
      data-result-card-interactive="true"
      role="button"
      tabIndex={0}
      aria-label="Collapse result card"
      aria-expanded={true}
      onClick={(event) => logic.handleCollapseControlClick(event)}
      onKeyDown={(event) => logic.handleCollapseControlKeyDown(event)}
      className="f3-ShrunkFooter relative bottom-auto left-auto right-auto flex items-end w-full overflow-hidden isolate z-8 cursor-pointer before:absolute before:inset-0 before:pointer-events-none before:z-0"
    >
      {
        <div className="flex flex-wrap gap-1 w-full justify-start pointer-events-auto relative z-1">
          {expandedMetadataFooter}
        </div>
      }
    </Button>
  ) : (
    <Button
      variant={viewMode === "list" ? "link" : "ghost"}
      render={<div />}
      data-testid="expanded-collapse-footer"
      data-result-card-interactive="true"
      role="button"
      tabIndex={0}
      aria-label="Collapse result card"
      aria-expanded={true}
      onClick={(event) => logic.handleCollapseControlClick(event)}
      onKeyDown={(event) => logic.handleCollapseControlKeyDown(event)}
      className="f3-ShrunkFooter relative bottom-auto left-auto right-auto flex items-end w-full overflow-hidden isolate z-8 cursor-pointer before:absolute before:inset-0 before:pointer-events-none before:z-0"
    >
      {
        <div className="flex flex-wrap gap-1 w-full justify-center pointer-events-auto relative z-1">
          {
            <div
              data-testid="shrinkable-footer-caret"
              aria-hidden="true"
              className={cn(
                "flex items-center justify-center size-7.5 flex-none pointer-events-none z-7 [.f3-ShrunkFooter[data-result-card-interactive='true']_&]:pointer-events-auto before:size-3.5",
              )}
            />
          }
        </div>
      }
    </Button>
  );

export const buildResultCardCollapseFooters = ({
  hasMetadataFooterContent,
  footerOverride,
  footerHeader,
  leadingMetadataFooterContent,
  afterTags,
  footerActions,
  entity,
  isCompact,
  shouldUseFixedCollapsedHeight,
  resolvedShrinkMode,
  shouldUsePendingPdfCollapsedLayout,
  shouldOverlayTagsOnMedia,
  isExpansionInteractive,
  viewMode,
  disableExpandControls,
  forceExpanded,
  state,
  isShrinkable,
  useOverlayCollapseControl,
  shouldRenderDatePillInMetadataFooterForList,
  hasMedia,
  tagsElement,
  logic,
}: {
  hasMetadataFooterContent: boolean;
  footerOverride: ReactNode;
  footerHeader: ReactNode;
  leadingMetadataFooterContent: ReactNode;
  afterTags: ReactNode;
  footerActions: ReactNode;
  entity: SearchResultEntity;
  isCompact: boolean;
  shouldUseFixedCollapsedHeight: boolean;
  resolvedShrinkMode: ResultCardShrinkMode;
  shouldUsePendingPdfCollapsedLayout: boolean;
  shouldOverlayTagsOnMedia: boolean;
  isExpansionInteractive: boolean;
  viewMode: ResultCardViewMode | undefined;
  disableExpandControls: boolean;
  forceExpanded: boolean;
  state: ResultCardLogicState;
  isShrinkable: boolean;
  useOverlayCollapseControl: boolean;
  shouldRenderDatePillInMetadataFooterForList: boolean;
  hasMedia: boolean;
  tagsElement: ReactNode | null;
  logic: ResultCardShellLogic;
}) => {
  const renderMetadataFooter = (centerControl?: ReactNode) =>
    hasMetadataFooterContent ? (
      <div className={cn("flex flex-col items-stretch gap-1 w-full min-w-0")}>
        {footerOverride ?? (
          <>
            {footerHeader}
            <div className="flex items-center justify-between gap-2 w-full min-w-0">
              <div
                className={cn(
                  "flex items-center gap-1 min-w-0",
                  centerControl != null && "flex-1",
                )}
              >
                {leadingMetadataFooterContent}
                {afterTags}
                {centerControl != null &&
                leadingMetadataFooterContent == null &&
                afterTags == null ? (
                  <div
                    aria-hidden
                    className="w-16 h-7.5 flex-none pointer-events-none"
                  />
                ) : null}
              </div>
              {centerControl != null ? (
                <div className="flex items-center justify-center min-w-0 shrink-0">
                  {centerControl}
                </div>
              ) : null}
              <div
                className={cn(
                  "flex items-center gap-1 justify-end",
                  centerControl != null && afterTags == null
                    ? "flex-1 min-w-0"
                    : "shrink-0",
                )}
              >
                {footerActions}
              </div>
            </div>
          </>
        )}
      </div>
    ) : null;
  const metadataFooter = renderMetadataFooter();
  const shouldOverlayTagsOnCollapsedText =
    (entity.type === "annotation" &&
      (isCompact ||
        (shouldUseFixedCollapsedHeight &&
          resolvedShrinkMode !== "annotation-preview"))) ||
    (entity.type === "pdf" &&
      (isCompact || shouldUsePendingPdfCollapsedLayout));
  const shouldOverlayMetadataFooter =
    shouldOverlayTagsOnMedia || shouldOverlayTagsOnCollapsedText;
  const collapsedMetadataFooter = renderMetadataFooter(
    isExpansionInteractive ? (
      <div
        data-testid="shrinkable-footer-caret"
        aria-hidden="true"
        className={cn(
          "flex items-center justify-center size-7.5 flex-none pointer-events-none z-7 [.f3-ShrunkFooter[data-result-card-interactive='true']_&]:pointer-events-auto before:size-3.5",
        )}
      />
    ) : undefined,
  );
  const shouldRenderCollapsedMetadataFooter =
    (shouldOverlayMetadataFooter || isCompact) &&
    viewMode !== "list" &&
    collapsedMetadataFooter != null;
  const expandedMetadataFooter = renderMetadataFooter(
    <div
      data-testid="shrinkable-footer-caret"
      aria-hidden="true"
      className={cn(
        "flex items-center justify-center size-7.5 flex-none pointer-events-none z-7 [.f3-ShrunkFooter[data-result-card-interactive='true']_&]:pointer-events-auto before:size-3.5",
      )}
    />,
  );
  const shouldRenderExpandedMetadataFooter =
    !disableExpandControls &&
    !forceExpanded &&
    state.isCardExpanded &&
    isShrinkable &&
    viewMode !== "list" &&
    expandedMetadataFooter != null;
  const shouldOverlayExpandedMetadataFooter =
    useOverlayCollapseControl && shouldRenderExpandedMetadataFooter;
  const shouldRenderInlineMetadataFooter =
    viewMode === "list"
      ? shouldRenderDatePillInMetadataFooterForList
      : !shouldRenderCollapsedMetadataFooter &&
        !shouldRenderExpandedMetadataFooter;
  const collapsedFooterPlacement =
    hasMedia && viewMode !== "list" ? "overlay" : "inline";
  const listMetadataTags =
    viewMode === "list" && tagsElement ? (
      <span
        role="presentation"
        data-result-card-interactive="true"
        onClick={(event) => event.stopPropagation()}
      >
        {tagsElement}
      </span>
    ) : null;
  const shrunkFooter = shouldRenderCollapsedMetadataFooter ? (
    <Button
      variant="ghost"
      render={<div />}
      data-testid="shrunk-footer"
      data-result-card-interactive={isExpansionInteractive ? "true" : undefined}
      role={isExpansionInteractive ? "button" : undefined}
      tabIndex={isExpansionInteractive ? 0 : undefined}
      aria-label={isExpansionInteractive ? "Expand result card" : undefined}
      aria-expanded={isExpansionInteractive ? false : undefined}
      onClick={
        isExpansionInteractive
          ? (event) =>
              logic.handleShrunkFooterClick(event, {
                canExpandCollapsedCard: isExpansionInteractive,
              })
          : undefined
      }
      onKeyDown={
        isExpansionInteractive
          ? (event) =>
              logic.handleExpandControlKeyDown(event, {
                canExpandCollapsedCard: isExpansionInteractive,
              })
          : undefined
      }
      className={cn(
        "f3-ShrunkFooter group-data-result-card-measuring-shrink/card:hidden",
        (collapsedFooterPlacement ?? "overlay") === "inline"
          ? "relative bottom-auto left-auto right-auto w-full"
          : "absolute bottom-2 left-0 right-0 w-auto",
        "flex items-end overflow-hidden isolate z-8 hover:bg-transparent",
        isExpansionInteractive ? "cursor-pointer" : "cursor-default",
        "before:absolute before:inset-0 before:pointer-events-none before:z-0",
      )}
    >
      {
        <div className="flex flex-wrap gap-1 w-full justify-start pointer-events-auto relative z-1">
          {collapsedMetadataFooter}
        </div>
      }
    </Button>
  ) : null;
  const collapsedExpandFooter =
    isExpansionInteractive && shrunkFooter == null ? (
      <Button
        variant={viewMode === "list" ? "link" : "ghost"}
        render={<div />}
        data-testid="collapsed-expand-footer"
        data-result-card-interactive="true"
        role="button"
        tabIndex={0}
        aria-label="Expand result card"
        aria-expanded={false}
        onClick={(event) =>
          logic.handleShrunkFooterClick(event, {
            canExpandCollapsedCard: isExpansionInteractive,
          })
        }
        onKeyDown={(event) =>
          logic.handleExpandControlKeyDown(event, {
            canExpandCollapsedCard: isExpansionInteractive,
          })
        }
        className="f3-ShrunkFooter group-data-result-card-measuring-shrink/card:hidden absolute bottom-0 left-0 right-0 flex items-end w-auto overflow-hidden isolate z-8 cursor-pointer before:absolute before:inset-0 before:pointer-events-none before:z-0"
      >
        {
          <div className="flex flex-wrap gap-1 w-full justify-center pointer-events-auto relative z-1">
            {
              <div
                data-testid="shrinkable-footer-caret"
                aria-hidden="true"
                className={cn(
                  "flex items-center justify-center size-7.5 flex-none pointer-events-none z-7 [.f3-ShrunkFooter[data-result-card-interactive='true']_&]:pointer-events-auto before:size-3.5",
                )}
              />
            }
          </div>
        }
      </Button>
    ) : null;
  const stackedCollapsedFooter =
    isCompact && viewMode !== "list" && !hasMedia
      ? (shrunkFooter ?? collapsedExpandFooter)
      : null;
  const contentShrinkFooter =
    stackedCollapsedFooter == null
      ? (shrunkFooter ?? collapsedExpandFooter)
      : undefined;
  const expandedCollapseFooter =
    useOverlayCollapseControl &&
    !disableExpandControls &&
    !forceExpanded &&
    state.isCardExpanded &&
    isShrinkable ? (
      shouldOverlayExpandedMetadataFooter ? (
        <Button
          variant="ghost"
          render={<div />}
          data-testid="expanded-collapse-footer"
          data-result-card-interactive="true"
          role="button"
          tabIndex={0}
          aria-label="Collapse result card"
          aria-expanded={true}
          onClick={(event) => logic.handleCollapseControlClick(event)}
          onKeyDown={(event) => logic.handleCollapseControlKeyDown(event)}
          className="f3-ShrunkFooter absolute bottom-0 left-0 right-0 flex items-end w-auto overflow-hidden isolate z-8 cursor-pointer before:absolute before:inset-0 before:pointer-events-none before:z-0"
        >
          {
            <div className="flex flex-wrap gap-1 w-full justify-start pointer-events-auto relative z-1">
              {expandedMetadataFooter}
            </div>
          }
        </Button>
      ) : (
        <Button
          variant={viewMode === "list" ? "link" : "ghost"}
          render={<div />}
          data-testid="expanded-collapse-footer"
          data-result-card-interactive="true"
          role="button"
          tabIndex={0}
          aria-label="Collapse result card"
          aria-expanded={true}
          onClick={(event) => logic.handleCollapseControlClick(event)}
          onKeyDown={(event) => logic.handleCollapseControlKeyDown(event)}
          className="f3-ShrunkFooter absolute bottom-0 left-0 right-0 flex items-end w-auto overflow-hidden isolate z-8 cursor-pointer before:absolute before:inset-0 before:pointer-events-none before:z-0"
        >
          {
            <div className="flex flex-wrap gap-1 w-full justify-center pointer-events-auto relative z-1">
              {
                <div
                  data-testid="shrinkable-footer-caret"
                  aria-hidden="true"
                  className={cn(
                    "flex items-center justify-center size-7.5 flex-none pointer-events-none z-7 [.f3-ShrunkFooter[data-result-card-interactive='true']_&]:pointer-events-auto before:size-3.5",
                  )}
                />
              }
            </div>
          }
        </Button>
      )
    ) : null;
  return {
    metadataFooter,
    shouldOverlayMetadataFooter,
    expandedMetadataFooter,
    shouldRenderExpandedMetadataFooter,
    shouldRenderInlineMetadataFooter,
    listMetadataTags,
    stackedCollapsedFooter,
    contentShrinkFooter,
    expandedCollapseFooter,
  };
};
