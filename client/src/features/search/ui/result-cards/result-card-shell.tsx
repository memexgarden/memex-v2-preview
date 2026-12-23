import { resolveResultCardContentProps } from "./result-card-content-props";
import { useResultCardShellState } from "./use-result-card-shell-state";
import { useResultCardEntityContext } from "./use-result-card-entity-context";
import { useResultCardShrinkLayout } from "./use-result-card-shrink-layout";
import { useResultCardActionContext } from "./result-card-action-context";
import { useResultCardInteractionHandlers } from "./use-result-card-interaction-handlers";
import { useResultCardActionMenu } from "./use-result-card-action-menu";
import { deriveResultCardFooters } from "./result-card-footers";
import { useResultCardFrameLayout } from "./use-result-card-frame-layout";
import { ResultCardFrameView } from "./result-card-frame-view";
import type { ResultCardResolvedProps } from "./result-card-types";
import { type ResultCardObservedState } from "./result-card-observer-and-tags";
export const ResultCardContent = (
  props: ResultCardResolvedProps & { observedState: ResultCardObservedState },
) => {
  const resolved = resolveResultCardContentProps(props);
  const shellState = useResultCardShellState(resolved);
  const entityContext = useResultCardEntityContext({
    ...shellState,
    ...resolved,
  });
  const shrinkLayout = useResultCardShrinkLayout({
    ...resolved,
    ...entityContext,
    ...shellState,
  });
  const actionContext = useResultCardActionContext({
    ...resolved,
    ...shellState,
    ...entityContext,
  });
  const interaction = useResultCardInteractionHandlers({
    ...actionContext,
    ...shellState,
    ...shrinkLayout,
    ...resolved,
  });
  const actionMenu = useResultCardActionMenu({
    ...shellState,
    ...actionContext,
    ...entityContext,
    ...resolved,
    ...interaction,
  });
  const footers = deriveResultCardFooters({
    ...resolved,
    ...actionContext,
    ...shellState,
    ...interaction,
    ...entityContext,
    ...actionMenu,
    ...shrinkLayout,
  });
  const frameLayout = useResultCardFrameLayout({
    ...shellState,
    ...shrinkLayout,
    ...footers,
    ...resolved,
    ...actionContext,
  });
  return (
    <ResultCardFrameView
      {...shellState}
      {...frameLayout}
      {...actionContext}
      {...resolved}
      {...shrinkLayout}
      {...footers}
      {...interaction}
      {...entityContext}
      {...actionMenu}
    />
  );
};
