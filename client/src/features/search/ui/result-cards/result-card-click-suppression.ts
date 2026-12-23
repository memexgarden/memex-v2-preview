import type { CardMouseEvent as MouseEvent } from "./shell-event-types";
import type { ResultCardCore } from "./result-card-core";

export type ResultCardClickSuppressionContext = Pick<
  ResultCardCore,
  "commitState"
>;

/** Swallows the click that follows a long press, a text selection or a closed overlay. */
export function createResultCardClickSuppression(
  ctx: ResultCardClickSuppressionContext,
) {
  let suppressUnderlyingClickUntil = 0;
  let suppressUnderlyingClickTimeout: number | null = null;
  let suppressNextCardClick = false;
  let suppressNextCardClickTimeout: number | null = null;

  const suppressUnderlyingClick = (event: globalThis.MouseEvent): void => {
    if (
      Date.now() > suppressUnderlyingClickUntil ||
      event
        .composedPath()
        .some(
          (target) =>
            target instanceof Element &&
            target.getAttribute("data-memex-overlay") === "true",
        )
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  };

  const clearSuppressNextCardClickTimeout = () => {
    if (suppressNextCardClickTimeout != null) {
      window.clearTimeout(suppressNextCardClickTimeout);
      suppressNextCardClickTimeout = null;
    }
  };

  const clearUnderlyingClickSuppressionTimeout = () => {
    if (suppressUnderlyingClickTimeout != null) {
      window.clearTimeout(suppressUnderlyingClickTimeout);
      suppressUnderlyingClickTimeout = null;
    }
  };

  const armNextCardClickSuppression = (timeoutMs = 0) => {
    suppressNextCardClick = true;
    clearSuppressNextCardClickTimeout();
    suppressNextCardClickTimeout = window.setTimeout(() => {
      suppressNextCardClick = false;
      suppressNextCardClickTimeout = null;
    }, timeoutMs);
  };

  const armUnderlyingClickSuppression = () => {
    suppressUnderlyingClickUntil = Date.now() + 400;
    clearUnderlyingClickSuppressionTimeout();
    ctx.commitState({ isSuppressingUnderlyingClick: true });
    suppressUnderlyingClickTimeout = window.setTimeout(() => {
      suppressUnderlyingClickTimeout = null;
      suppressUnderlyingClickUntil = 0;
      ctx.commitState({ isSuppressingUnderlyingClick: false });
    }, 400);
  };

  /** Takes the armed suppression, so the next click works again. */
  const consumeNextCardClickSuppression = (): boolean => {
    if (!suppressNextCardClick) {
      return false;
    }
    suppressNextCardClick = false;
    clearSuppressNextCardClickTimeout();
    return true;
  };

  const clearTimeouts = () => {
    clearSuppressNextCardClickTimeout();
    clearUnderlyingClickSuppressionTimeout();
  };

  return {
    suppressUnderlyingClick,
    armNextCardClickSuppression,
    armUnderlyingClickSuppression,
    consumeNextCardClickSuppression,
    clearTimeouts,
  };
}

export type ResultCardClickSuppression = ReturnType<
  typeof createResultCardClickSuppression
>;
