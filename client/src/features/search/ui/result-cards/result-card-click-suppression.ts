import type { CardMouseEvent as MouseEvent } from "./shell-event-types";
import type { ResultCardCore } from "./result-card-core";

export type ResultCardClickSuppressionContext = Pick<
  ResultCardCore,
  "commitState" | "getState"
>;

/** Swallows the click that follows a long press, a text selection or a closed overlay. */
export function createResultCardClickSuppression(
  ctx: ResultCardClickSuppressionContext,
) {
  let suppressNextCardClick = false;
  let suppressNextCardClickTimeout: number | null = null;

  const suppressUnderlyingClick = (event: globalThis.MouseEvent): void => {
    // A drag gives no click and leaves this armed. A click with detail 0 comes
    // from the keyboard or a script, so it never belongs to the press.
    if (!ctx.getState().isSuppressingUnderlyingClick || event.detail === 0) {
      return;
    }
    disarmUnderlyingClickSuppression();
    if (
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

  const armNextCardClickSuppression = (timeoutMs = 0) => {
    suppressNextCardClick = true;
    clearSuppressNextCardClickTimeout();
    suppressNextCardClickTimeout = window.setTimeout(() => {
      suppressNextCardClick = false;
      suppressNextCardClickTimeout = null;
    }, timeoutMs);
  };

  const armUnderlyingClickSuppression = () => {
    ctx.commitState({ isSuppressingUnderlyingClick: true });
  };

  /** A press can end without a click, so the next press also disarms. */
  const disarmUnderlyingClickSuppression = () => {
    if (ctx.getState().isSuppressingUnderlyingClick) {
      ctx.commitState({ isSuppressingUnderlyingClick: false });
    }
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
  };

  return {
    suppressUnderlyingClick,
    armNextCardClickSuppression,
    armUnderlyingClickSuppression,
    disarmUnderlyingClickSuppression,
    consumeNextCardClickSuppression,
    clearTimeouts,
  };
}

export type ResultCardClickSuppression = ReturnType<
  typeof createResultCardClickSuppression
>;
