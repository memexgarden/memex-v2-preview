import {
  isResultCardInteractiveTarget,
  isResultCardMobileActionTarget,
} from "./card-event-targets";
import {
  saveResultCardScrollPosition,
  scrollElementToStoredOrFallbackTopOffset,
} from "./card-measurement";
import type {
  CardKeyboardEvent as KeyboardEvent,
  CardMouseEvent as MouseEvent,
} from "./shell-event-types";
import type { ResultCardCore } from "./result-card-core";
import type { ResultCardElements } from "./result-card-elements";

export interface ResultCardExpansionContext extends Pick<
  ResultCardCore,
  "commitState" | "getInputs" | "getState"
> {
  readonly elements: Pick<ResultCardElements, "cardRef">;
}

/** Expands and collapses a result card and scrolls a collapsed card back to its place. */
export function createResultCardExpansion(ctx: ResultCardExpansionContext) {
  let collapseScrollAnimationFrame: number | null = null;

  const clearCollapseScrollAnimationFrame = () => {
    if (collapseScrollAnimationFrame != null) {
      window.cancelAnimationFrame(collapseScrollAnimationFrame);
      collapseScrollAnimationFrame = null;
    }
  };

  /** The shrink state that render shows: the precalculated one, else the measured one. */
  const isShownShrinkable = (): boolean =>
    ctx.getInputs().precalculatedShrinkable ?? ctx.getState().isShrinkable;

  const isCollapsedCardExpandable = (): boolean =>
    !ctx.getState().isCardExpanded && isShownShrinkable();

  const expandCard = () => {
    const cardElement = ctx.elements.cardRef.current;
    if (cardElement != null && ctx.getInputs().entity.type !== "annotation") {
      saveResultCardScrollPosition(ctx.getInputs().entity.id, cardElement);
    }

    ctx.commitState({ isCardExpanded: true });
    collapseIfExpandControlsDisabled();
  };

  const collapseCard = () => {
    ctx.commitState({ isCardExpanded: false });
    if (ctx.getInputs().entity.type !== "annotation") {
      scheduleCollapseScrollToCardTop();
    }
  };

  const collapseIfExpandControlsDisabled = (): void => {
    if (
      ctx.getState().isCardExpanded &&
      ctx.getInputs().disableExpandControls === true
    ) {
      collapseCard();
    }
  };

  const scheduleCollapseScrollToCardTop = () => {
    clearCollapseScrollAnimationFrame();
    collapseScrollAnimationFrame = window.requestAnimationFrame(() => {
      collapseScrollAnimationFrame = null;
      const cardElement = ctx.elements.cardRef.current;
      if (cardElement == null) {
        return;
      }

      scrollElementToStoredOrFallbackTopOffset(
        ctx.getInputs().entity.id,
        cardElement,
      );
    });
  };

  const consumeHandledClick = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.nativeEvent.stopImmediatePropagation();
  };

  const handleExpandControlKeyDown = (
    event: KeyboardEvent<HTMLElement>,
    params?: {
      canExpandCollapsedCard?: boolean;
    },
  ) => {
    if (!(params?.canExpandCollapsedCard ?? isCollapsedCardExpandable())) {
      return;
    }

    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    expandCard();
  };

  const handleCollapseControlKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    collapseCard();
  };

  const handleTextClick = (
    event: MouseEvent<HTMLDivElement>,
    params?: {
      canExpandCollapsedCard?: boolean;
    },
  ) => {
    if (!(params?.canExpandCollapsedCard ?? isCollapsedCardExpandable())) {
      return;
    }

    const target = event.target as HTMLElement | null;
    if (
      isResultCardMobileActionTarget(target) ||
      isResultCardInteractiveTarget(target)
    ) {
      return;
    }

    consumeHandledClick(event);
    expandCard();
  };

  const handleCollapseControlClick = (event: MouseEvent<HTMLElement>) => {
    consumeHandledClick(event);
    collapseCard();
  };

  const handleShrunkFooterClick = (
    event: MouseEvent<HTMLElement>,
    params?: {
      canExpandCollapsedCard?: boolean;
    },
  ) => {
    if (!(params?.canExpandCollapsedCard ?? isCollapsedCardExpandable())) {
      return;
    }

    consumeHandledClick(event);
    expandCard();
  };

  return {
    isCollapsedCardExpandable,
    expandCard,
    collapseIfExpandControlsDisabled,
    consumeHandledClick,
    handleExpandControlKeyDown,
    handleCollapseControlKeyDown,
    handleTextClick,
    handleCollapseControlClick,
    handleShrunkFooterClick,
    clearCollapseScrollAnimationFrame,
  };
}

export type ResultCardExpansion = ReturnType<typeof createResultCardExpansion>;
