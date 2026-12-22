import type {
  UniversalResultCardProps,
  UniversalResultCardResolvedProps,
} from "./result-card-types";
import { UniversalResultCardContent } from "./universal-result-card-content";
import "@/features/core/ui/components/result-card-frame/result-card-content.css";
import {
  type ResultCardAnnotationHydrationState,
  type SearchResultPreviewMode,
  getAnnotationResultContentReadinessKey,
  shouldShowResultCardUnsortedPill,
} from "./utils/top-level-helpers";
import { type CachedImageSourceMode } from "@/features/image-support/ui/cached-image";
import type { ResultCardActions, ResultCardViewMode } from "./logic-state";
import { type BookTitleSectionVisibility } from "./constants";
import { ResultCardObserver } from "./result-card-observer-and-tags";
import { ResultCardFrame } from "@/features/search/ui/result-cards/result-card-frame";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { ExtUIContextType } from "@/features/core/live/ui/types";
export type { CachedImageSourceMode } from "@/features/image-support/ui/cached-image";
export { TwitterProfileClaimCard } from "../content-types/twitter-profile-claim-card";
export { ResultCardFrame } from "@/features/search/ui/result-cards/result-card-frame";
export { LoadingRowSkeleton } from "./loading-row-skeleton";
export {
  getAnnotationResultContentReadinessKey,
  shouldShowResultCardUnsortedPill,
} from "./utils/top-level-helpers";
export type {
  ResultCardAnnotationHydrationState,
  SearchResultPreviewMode,
} from "./utils/top-level-helpers";
export type { BookTitleSectionVisibility } from "./constants";
export type { ResultCardLogic } from "./logic";
export type {
  ResultCardDataProps,
  ResultCardHeightChangeHandler,
} from "./result-card-types";
export type { ResultCardActions, ResultCardViewMode } from "./logic-state";

const UniversalResultCardWithInjectedContext = (
  props: UniversalResultCardResolvedProps,
) => {
  const globalLogic = props.globalLogic ?? props.context?.globalLogic;
  const hasContext = props.context != null;
  return globalLogic ? (
    <ResultCardObserver
      globalLogic={globalLogic}
      entityId={props.entity?.id ?? props.contentId}
      observe={{
        contentEntities: hasContext && props.contentEntitiesById == null,
        referencesByContentEntityId:
          hasContext && props.referencesByContentEntityId == null,
        currentUserId: hasContext && props.currentUserId == null,
        deviceInfo: hasContext && props.deviceInfo == null,
      }}
    >
      {(observedState) => (
        <UniversalResultCardContent {...props} observedState={observedState} />
      )}
    </ResultCardObserver>
  ) : (
    <UniversalResultCardContent {...props} observedState={{}} />
  );
};
const UniversalResultCardWithHook = (props: UniversalResultCardProps) => {
  const context = useUIContext();
  return (
    <UniversalResultCardWithInjectedContext
      {...props}
      context={(props.context as ExtUIContextType | undefined) ?? context}
    />
  );
};
export const UniversalResultCard = (props: UniversalResultCardProps) => {
  const providedContext = props.context;
  if (providedContext != null) {
    return (
      <UniversalResultCardWithInjectedContext
        {...props}
        context={providedContext}
      />
    );
  }
  if (props.useExplicitDataOnly === true) {
    return <UniversalResultCardWithInjectedContext {...props} />;
  }
  return <UniversalResultCardWithHook {...props} />;
};

export { measureResultCardPretextTextBody } from "./utils/pretext-text-measurement";
