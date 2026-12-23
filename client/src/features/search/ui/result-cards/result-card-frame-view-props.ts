import type { useResultCardShellState } from "./use-result-card-shell-state";
import type { useResultCardFrameLayout } from "./use-result-card-frame-layout";
import type { useResultCardActionContext } from "./result-card-action-context";
import type { resolveResultCardContentProps } from "./result-card-content-props";
import type { useResultCardShrinkLayout } from "./use-result-card-shrink-layout";
import type { deriveResultCardFooters } from "./result-card-footers";
import type { useResultCardInteractionHandlers } from "./use-result-card-interaction-handlers";
import type { useResultCardEntityContext } from "./use-result-card-entity-context";
import type { useResultCardActionMenu } from "./use-result-card-action-menu";

export type ResultCardFrameViewProps = ReturnType<
  typeof useResultCardShellState
> &
  ReturnType<typeof useResultCardFrameLayout> &
  ReturnType<typeof useResultCardActionContext> &
  ReturnType<typeof resolveResultCardContentProps> &
  ReturnType<typeof useResultCardShrinkLayout> &
  ReturnType<typeof deriveResultCardFooters> &
  ReturnType<typeof useResultCardInteractionHandlers> &
  ReturnType<typeof useResultCardEntityContext> &
  ReturnType<typeof useResultCardActionMenu>;
