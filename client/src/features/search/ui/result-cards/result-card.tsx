import type {
  ResultCardProps,
  ResultCardResolvedProps,
} from "./result-card-types";
import { ResultCardContent } from "./result-card-shell";
import { ResultCardObserver } from "./result-card-observer-and-tags";
import { useUIContext } from "@/features/core/live/ui/context-provider";
export const ResultCardWithInjectedContext = (
  props: ResultCardResolvedProps,
) => {
  const globalLogic = props.providedContext?.globalLogic ?? props.globalLogic;
  const hasContext = props.providedContext != null;
  return globalLogic ? (
    <ResultCardObserver
      globalLogic={globalLogic}
      entityId={props.entity?.id}
      observe={{
        contentEntities: hasContext && props.contentEntitiesById == null,
        referencesByContentEntityId:
          hasContext && props.referencesByContentEntityId == null,
        currentUserId: hasContext && props.currentUserId == null,
        deviceInfo: hasContext && props.deviceInfo == null,
        contentProcessingByEntityId: hasContext,
        usersById: hasContext,
      }}
    >
      {(observedState) => (
        <ResultCardContent {...props} observedState={observedState} />
      )}
    </ResultCardObserver>
  ) : (
    <ResultCardContent {...props} observedState={{}} />
  );
};
const ResultCardWithHook = (props: ResultCardProps) => {
  const context = useUIContext();
  return (
    <ResultCardWithInjectedContext
      {...props}
      providedContext={props.providedContext ?? context}
    />
  );
};
export const ResultCard = (props: ResultCardProps) => {
  const providedContext = props.providedContext;
  if (providedContext != null) {
    return (
      <ResultCardWithInjectedContext
        {...props}
        providedContext={providedContext}
      />
    );
  }
  if (props.useExplicitDataOnly === true) {
    return <ResultCardWithInjectedContext {...props} />;
  }
  return <ResultCardWithHook {...props} />;
};
