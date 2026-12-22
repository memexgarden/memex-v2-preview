import type { SearchResultEntity } from "../search-container/logic";
import {
  isBrowserModifiedClick,
  isResultCardInteractiveTarget,
  isResultCardLinkTarget,
  isResultCardMobileActionTarget,
} from "./card-event-targets";
import type { ResultCardActions } from "./logic-state";
import type {
  CardMouseEvent as MouseEvent,
  CardPointerEvent as PointerEvent,
} from "./shell-event-types";
import type { ResultCardCore } from "./result-card-core";
import type { ResultCardExpansion } from "./result-card-expansion";
import type { ResultCardOverlays } from "./result-card-overlays";
import type { ResultCardClickSuppression } from "./result-card-click-suppression";

export interface ResultCardClicksContext extends Pick<
  ResultCardCore,
  "getInputs" | "getState"
> {
  readonly expansion: Pick<
    ResultCardExpansion,
    "consumeHandledClick" | "expandCard" | "isCollapsedCardExpandable"
  >;
  readonly overlays: Pick<ResultCardOverlays, "openMobileActionSheet">;
  readonly suppression: Pick<
    ResultCardClickSuppression,
    "consumeNextCardClickSuppression"
  >;
}

/** Decides what a click on a result card does. */
export function createResultCardClicks(ctx: ResultCardClicksContext) {
  /**
   * Sets the card link's URL when the pointer reaches it, before the browser
   * can open it (modified click, middle click, link context menu).
   */
  const syncCardLinkUrl = (
    event: PointerEvent<HTMLAnchorElement>,
    getLinkUrl: () => string | null,
  ) => {
    const url = getLinkUrl();
    if (url) {
      event.currentTarget.href = url;
      return;
    }
    event.currentTarget.removeAttribute("href");
  };

  const handleCardFrameClickCapture = <E extends MouseEvent<HTMLDivElement>>(
    event: E,
    params: {
      selectOnlyInteractions: boolean;
      isSelectionViewActive: boolean;
      onClick: ((event: E) => void) | undefined;
      canExpandCollapsedCard: boolean;
    },
  ): void => {
    if (isResultCardLinkTarget(event.target)) {
      if (!params.isSelectionViewActive && isBrowserModifiedClick(event)) {
        // The browser opens the card link in a new tab or window.
        event.stopPropagation();
        return;
      }
      event.preventDefault();
    }
    if (params.selectOnlyInteractions) {
      event.preventDefault();
      event.stopPropagation();
      params.onClick?.(event);
      return;
    }
    handleCardClickCapture(event, ctx.getInputs().entity.type, {
      canExpandCollapsedCard: params.canExpandCollapsedCard,
    });
  };

  const handleCardClick = <E extends MouseEvent<HTMLDivElement>>(
    event: E,
    params: {
      disableActions?: boolean;
      disableClickToExpand?: boolean;
      isSelectionViewActive?: boolean;
      shouldShowDashboardActionSheet: boolean;
      entityId: string;
      index?: number;
      onClick: (e?: E) => void;
      onToggleSelection?: ResultCardActions["toggleSelection"];
      onSelectRange?: ResultCardActions["selectRange"];
      canExpandCollapsedCard?: boolean;
    },
  ) => {
    const shouldExpandCollapsedCard =
      params.canExpandCollapsedCard ??
      ctx.expansion.isCollapsedCardExpandable();

    if (ctx.suppression.consumeNextCardClickSuppression()) {
      event.stopPropagation();
      return;
    }

    const target = event.target as HTMLElement | null;

    if (
      params.shouldShowDashboardActionSheet &&
      !params.disableActions &&
      isResultCardMobileActionTarget(target)
    ) {
      event.stopPropagation();
      ctx.overlays.openMobileActionSheet();
      return;
    }
    if (isResultCardInteractiveTarget(target)) {
      event.stopPropagation();
      return;
    }
    if (ctx.getState().isTagPickerOpen) {
      event.stopPropagation();
      return;
    }
    if (shouldExpandCollapsedCard && !params.disableClickToExpand) {
      ctx.expansion.consumeHandledClick(event);
      ctx.expansion.expandCard();
      return;
    }
    if (params.shouldShowDashboardActionSheet && !params.disableActions) {
      event.stopPropagation();
      ctx.overlays.openMobileActionSheet();
      return;
    }
    if (!params.disableActions && event.shiftKey) {
      event.stopPropagation();
      event.preventDefault();
      params.onSelectRange?.(params.index ?? 0);
      return;
    }
    if (params.isSelectionViewActive) {
      params.onClick(event);
      return;
    }
    if (!params.disableActions && (event.metaKey || event.ctrlKey)) {
      event.stopPropagation();
      params.onToggleSelection?.(params.entityId, {
        index: params.index,
      });
      return;
    }
    params.onClick(event);
  };

  const handleCardDoubleClick = <E extends MouseEvent<HTMLDivElement>>(
    event: E,
    onDoubleClick?: (e?: E) => void,
  ) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-result-card-tag-pill="true"]')) {
      return;
    }
    if (isResultCardInteractiveTarget(target)) {
      event.stopPropagation();
      return;
    }
    onDoubleClick?.(event);
  };

  const handleCardClickCapture = (
    event: MouseEvent<HTMLDivElement>,
    entityType: SearchResultEntity["type"],
    params?: { canExpandCollapsedCard?: boolean },
  ) => {
    if (ctx.suppression.consumeNextCardClickSuppression()) {
      ctx.expansion.consumeHandledClick(event);
      return;
    }

    const shouldExpandCollapsedCard =
      params?.canExpandCollapsedCard ??
      ctx.expansion.isCollapsedCardExpandable();
    const target = event.target as HTMLElement | null;
    if (ctx.getState().isTagPickerOpen) {
      if (
        target != null &&
        ctx.getState().tagPickerSurfaceElement?.contains(target)
      ) {
        return;
      }
      if (
        target?.closest('[data-memex-overlay="true"], [data-overlay-id]') ==
        null
      ) {
        event.stopPropagation();
      }
      return;
    }
    if (entityType !== "annotation" || !shouldExpandCollapsedCard) {
      return;
    }
    if (target?.closest('[data-result-card-tag-pill="true"]')) {
      return;
    }
    if (isResultCardMobileActionTarget(target)) {
      return;
    }
    if (isResultCardInteractiveTarget(target)) {
      return;
    }

    ctx.expansion.consumeHandledClick(event);
    ctx.expansion.expandCard();
  };

  return {
    syncCardLinkUrl,
    handleCardFrameClickCapture,
    handleCardClick,
    handleCardDoubleClick,
    handleCardClickCapture,
  };
}

export type ResultCardClicks = ReturnType<typeof createResultCardClicks>;
