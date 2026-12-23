import {
  AnnotationAuthorIdentity,
  buildPublicProfileFallbackFromUserRecord,
} from "./utils/top-level-helpers";
import {
  TagEntity,
  AnnotationEntity,
} from "@app/common/features/page-interactions/types";
import { emptyResultTagStore } from "./result-card-observer-and-tags";
import { type CSSProperties } from "react";
import { shouldIncludeBottomSystemSafeArea } from "@/features/core/utils/device-info";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { getCanonicalContentEntityId } from "@/features/core/utils/content-entity-cache";
import { resolveEntityFromCache } from "./logic";
import { getCurrentLocationSearch } from "./utils/mobile-open";
import type { useResultCardShellState } from "./use-result-card-shell-state";
import type { resolveResultCardContentProps } from "./result-card-content-props";

export const useResultCardEntityContext = ({
  context,
  passedGlobalLogic,
  isObsidianHostedDashboard,
  observedState,
  state,
  rawContentEntitiesById,
  passedReferencesByContentEntityId,
  passedCurrentUserId,
  deviceInfo,
  shadowRoot,
  entity,
  suppressAnnotationAuthorHeader,
  bgModules,
  services,
  resultActions,
  passedTagEntitiesById,
}: ReturnType<typeof useResultCardShellState> &
  ReturnType<typeof resolveResultCardContentProps>) => {
  const resultCardGlobalLogic = context?.globalLogic ?? passedGlobalLogic;
  const settingsLogic = resultCardGlobalLogic?.plugins.settings;
  const isObsidianHostedSurface = isObsidianHostedDashboard(
    getCurrentLocationSearch(),
  );
  const resultTemplateSettings = observedState.resultTemplates ?? {};
  const loadedContentEntitiesById = state.loadedContentEntitiesById;
  const contentEntitiesById = (() => ({
    ...rawContentEntitiesById,
    ...loadedContentEntitiesById,
  }))();
  const referencesByContentEntityId =
    passedReferencesByContentEntityId ??
    observedState.referencesByContentEntityId ??
    {};
  const currentUserId = passedCurrentUserId ?? observedState.currentUserId;
  const includeBottomSafeArea = shouldIncludeBottomSystemSafeArea(deviceInfo);
  const mobileActionSheetStyle: CSSProperties &
    Record<"--memex-mobile-action-sheet-bottom-safe-area", string> = {
    "--memex-mobile-action-sheet-bottom-safe-area": includeBottomSafeArea
      ? "env(safe-area-inset-bottom, 0px)"
      : "0px",
  };
  const mobileActionSheetPortalContainer =
    shadowRoot ?? (typeof document !== "undefined" ? document.body : null);
  const cachedResultEntity = resolveEntityFromCache(
    contentEntitiesById,
    entity.id,
  );
  const annotationSizingEntity =
    entity.type === "annotation" && cachedResultEntity?.type === "annotation"
      ? (cachedResultEntity as AnnotationEntity)
      : (entity as AnnotationEntity);
  const canonicalResultContentId =
    getCanonicalContentEntityId(cachedResultEntity ?? entity) ?? entity.id;
  const autoTaggingProcessing =
    observedState.contentProcessingByEntityId?.[canonicalResultContentId] ??
    observedState.contentProcessingByEntityId?.[entity.id];
  const hasActiveLibraryAutoTaggingRules = Object.values(
    observedState.autoTaggingRulesById ?? {},
  ).some((rule) => rule.enabled);
  const isAutoTagging =
    hasActiveLibraryAutoTaggingRules &&
    autoTaggingProcessing?.overallStatus !== "failed" &&
    (autoTaggingProcessing?.autoTaggingStatus === "pending" ||
      autoTaggingProcessing?.autoTaggingStatus === "running");
  const hasAutoTaggingFailure =
    hasActiveLibraryAutoTaggingRules &&
    autoTaggingProcessing?.autoTaggingStatus === "failed";
  const actionTargetContentId =
    entity.type === "annotation" ? entity.id : canonicalResultContentId;
  const tagPickerContentId = actionTargetContentId;
  const isForeignAnnotation =
    entity.type === "annotation" &&
    currentUserId != null &&
    entity.user_id !== currentUserId;
  const legacyForeignAnnotationAuthor =
    isForeignAnnotation && entity.user_id != null
      ? buildPublicProfileFallbackFromUserRecord({
          userId: entity.user_id,
          value: observedState.usersById?.[entity.user_id],
        })
      : null;
  const foreignAnnotationAuthorName =
    legacyForeignAnnotationAuthor?.name?.trim() || "Anonymous User";
  const annotationAuthorHeader =
    !suppressAnnotationAuthorHeader &&
    isForeignAnnotation &&
    entity.user_id != null ? (
      <AnnotationAuthorIdentity
        userId={entity.user_id}
        profileLogic={resultCardGlobalLogic}
        fallbackName={foreignAnnotationAuthorName}
        bgModules={bgModules}
        runtimeConfig={services?.runtimeConfig}
      />
    ) : undefined;
  const canSaveForeignAnnotation =
    isForeignAnnotation && resultActions?.saveAnnotationToLibrary != null;
  const canChangeAnnotationPrivacy =
    entity.type === "annotation" &&
    currentUserId != null &&
    entity.user_id === currentUserId &&
    resultActions?.setNotePrivate != null;
  const isForeignAnnotationSaved =
    typeof (
      entity as AnnotationEntity & {
        userLibraryId?: unknown;
      }
    ).userLibraryId === "string";
  const notesReferenceCacheKey = canonicalResultContentId;
  const cachedResultTagIds = cachedResultEntity?.tag_ids;
  const entityResultTagIds = entity.tag_ids;
  const resultTagIds =
    cachedResultTagIds != null && cachedResultTagIds.length > 0
      ? cachedResultTagIds
      : entityResultTagIds != null && entityResultTagIds.length > 0
        ? entityResultTagIds
        : (entityResultTagIds ?? []);
  const tagsState = useLogicState(
    passedTagEntitiesById == null
      ? (resultCardGlobalLogic?.plugins.tags ?? emptyResultTagStore)
      : emptyResultTagStore,
  );
  const tagEntitiesById: Record<string, TagEntity> = {};
  for (const tagId of state.isTemplateEditorOpen
    ? new Set([...resultTagIds, ...(entityResultTagIds ?? [])])
    : []) {
    const tag = (passedTagEntitiesById ?? tagsState.tagEntities)[tagId];
    if (tag != null) {
      tagEntitiesById[tagId] = tag;
    }
  }
  return {
    resultCardGlobalLogic,
    settingsLogic,
    isObsidianHostedSurface,
    resultTemplateSettings,
    contentEntitiesById,
    referencesByContentEntityId,
    currentUserId,
    mobileActionSheetStyle,
    mobileActionSheetPortalContainer,
    annotationSizingEntity,
    canonicalResultContentId,
    hasActiveLibraryAutoTaggingRules,
    isAutoTagging,
    hasAutoTaggingFailure,
    actionTargetContentId,
    tagPickerContentId,
    annotationAuthorHeader,
    canSaveForeignAnnotation,
    canChangeAnnotationPrivacy,
    isForeignAnnotationSaved,
    notesReferenceCacheKey,
    resultTagIds,
    tagEntitiesById,
  };
};
