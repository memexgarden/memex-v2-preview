import type {
  ResultCardDataProps,
  UniversalResultCardResolvedProps,
} from "./result-card-types";
import {
  getPdfIngestionStatus,
  isPdfIndexingStatusInProgress,
} from "./utils/pdf-ingestion-status";
import { SearchResultEntity } from "../search-container/logic";
import { SearchLogicDependencies } from "../search-container/search-logic-types";
import { ContentEntity } from "@app/common/features/page-interactions/types";
import { type ResultCardObservedState } from "./result-card-observer-and-tags";
import { useEffect } from "react";
import { useLogic } from "@/features/core/logic/use-logic";
import { useFrontendApp } from "@/features/core/ui/frontend-app-context";
import {
  useUICapabilities,
  useMemexEditorContext,
} from "@/features/core/live/ui/ui-capabilities";
import { ExtUIContextType } from "@/features/core/live/ui/types";
import { resolveEntityFromCache } from "./logic";
import { UniversalResultCardViewLogic } from "./universal-result-card-view-logic";
import { useScopedResultEditorRuntime } from "./utils/scoped-result-editor-runtime";

export const useUniversalResultCardData = ({
  props,
  context,
  observedState,
  passedEntity,
  contentId,
  selectionContentId,
}: {
  props: UniversalResultCardResolvedProps;
  context: ExtUIContextType | undefined;
  observedState: ResultCardObservedState;
  passedEntity: SearchResultEntity | undefined;
  contentId: string | undefined;
  selectionContentId: string | undefined;
}) => {
  const { referenceResolutionState } = useMemexEditorContext();
  const { browserNavigation } = useFrontendApp().services;
  const uiCapabilities = useUICapabilities();
  const services = props.services ?? context?.services;
  const bgModules = props.bgModules ?? context?.bgModules;
  const events = props.events ?? context?.events;
  const globalLogic = props.globalLogic ?? context?.globalLogic;
  const rawContentEntitiesById =
    props.contentEntitiesById ?? observedState.contentEntities ?? {};
  const rawResolvedEntity =
    passedEntity ||
    (contentId
      ? resolveEntityFromCache(rawContentEntitiesById, contentId)
      : undefined);
  const addContentEntitiesToCache =
    props.addContentEntitiesToCache ??
    ((entities: ContentEntity[]) =>
      globalLogic?.addContentEntitiesToCache(entities));
  const displayContext = props.displayContext as
    SearchLogicDependencies["displayContext"] | undefined;
  const openVideoMiniPlayer =
    props.openVideoMiniPlayer ?? globalLogic?.openVideoMiniPlayer;
  const emitEvent = props.emitEvent ?? ((event) => events?.emitDetached(event));
  const logicInputs1: ConstructorParameters<
    typeof UniversalResultCardViewLogic
  >[0]["initialInputs"] = {
    resolvedEntityKey: `${rawResolvedEntity?.id ?? ""}:${rawResolvedEntity?.updated_at ?? ""}`,
    passedEntity,
    contentId,
    rawContentEntitiesById,
    searchBgModule: bgModules?.search,
    errorHandling: bgModules?.errorHandling,
    addContentEntitiesToCache,
    displayContext,
    emitEvent,
    onSegmentClick: props.onSegmentClick,
    openVideoMiniPlayer,
  };
  const { logic: viewLogic, state: viewState } = useLogic({
    LogicClass: UniversalResultCardViewLogic,
    deps: { services: { browserNavigation }, storage: {}, api: {} },
    inputs: logicInputs1,
  });
  const loadedContentEntitiesById = viewState.loadedContentEntitiesById;
  const contentEntitiesById = (() => ({
    ...rawContentEntitiesById,
    ...loadedContentEntitiesById,
  }))();
  const referencesByContentEntityId =
    props.referencesByContentEntityId ??
    observedState.referencesByContentEntityId ??
    {};
  const currentUserId = props.currentUserId ?? observedState.currentUserId;
  const deviceInfo = props.deviceInfo ?? observedState.deviceInfo;
  const searchResultDateFormat =
    props.searchResultDateFormat ?? observedState.searchResultDateFormat;
  const shadowRoot = props.shadowRoot ?? context?.shadowRoot;
  const hasShadowRoot = props.hasShadowRoot ?? shadowRoot != null;
  const onRequestModeChange = props.onRequestModeChange;
  const contentEntityResolver =
    props.contentEntityResolver ??
    // oxlint-disable-next-line memex-logic/logic-render-reads -- one resolver per global Logic, which reads that Logic's state when it is called; keyed on the Logic, so it cannot go stale.
    viewLogic.getFallbackContentEntityResolver(globalLogic);
  const cardDataProps: ResultCardDataProps = {
    services,
    bgModules,
    events,
    globalLogic,
    contentEntitiesById,
    referencesByContentEntityId,
    tagEntitiesById: props.tagEntitiesById,
    currentUserId,
    deviceInfo,
    searchResultDateFormat,
    hasShadowRoot,
    shadowRoot,
    addContentEntitiesToCache,
    openVideoMiniPlayer,
    emitEvent,
    onRequestModeChange,
    contentEntityResolver,
  };
  const readOnlyEditorRuntime = useScopedResultEditorRuntime({
    uiCapabilities,
    services,
    bgModules,
    events,
    globalLogic,
    shadowRoot,
    contentEntitiesById,
    referencesByContentEntityId,
    tagEntitiesById: props.tagEntitiesById ?? {},
    currentUserId,
    currentContentEntity: observedState.currentContentEntity,
    deviceInfo,
  });
  const resolvedEntity =
    passedEntity ||
    (contentId
      ? resolveEntityFromCache(contentEntitiesById, contentId)
      : undefined);
  const entity = viewState.polledEntity ?? resolvedEntity;
  const selectionActionContentId = selectionContentId ?? entity?.id;
  const effectiveSearchEntity = entity as SearchResultEntity | undefined;
  const effectivePdfStatus =
    effectiveSearchEntity != null
      ? getPdfIngestionStatus(effectiveSearchEntity)
      : undefined;
  const passedAddContentEntitiesToCache = props.addContentEntitiesToCache;
  // Effect: interval timer that polls the indexing status of a PDF while it is being indexed.
  useEffect(() => {
    if (
      effectiveSearchEntity?.type !== "pdf" ||
      effectiveSearchEntity.pendingPdfImport?.status === "uploading" ||
      !isPdfIndexingStatusInProgress(effectivePdfStatus) ||
      bgModules?.pageInteractions?.getContentEntities == null
    ) {
      return;
    }
    let isCancelled = false;
    const contentId = effectiveSearchEntity.id;
    const cacheEntities =
      passedAddContentEntitiesToCache ??
      (globalLogic != null
        ? (entities: ContentEntity[]) =>
            globalLogic.addContentEntitiesToCache(entities)
        : undefined);
    const intervalId = window.setInterval(() => {
      void viewLogic.pollPdfIndexingStatus({
        bgModules,
        contentId,
        isCancelled: () => isCancelled,
        addContentEntitiesToCache: cacheEntities,
      });
    }, 5000);
    return () => {
      isCancelled = true;
      window.clearInterval(intervalId);
    };
  }, [
    viewLogic,
    passedAddContentEntitiesToCache,
    globalLogic,
    bgModules,
    effectiveSearchEntity?.id,
    effectivePdfStatus,
    effectiveSearchEntity?.pendingPdfImport?.status,
    effectiveSearchEntity?.type,
  ]);
  return {
    referenceResolutionState,
    services,
    bgModules,
    displayContext,
    viewLogic,
    viewState,
    contentEntitiesById,
    referencesByContentEntityId,
    currentUserId,
    searchResultDateFormat,
    contentEntityResolver,
    cardDataProps,
    readOnlyEditorRuntime,
    entity,
    selectionActionContentId,
    effectiveSearchEntity,
  };
};
