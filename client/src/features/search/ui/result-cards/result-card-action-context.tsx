import {
  estimateTweetTextLineCount,
  getTweetDisplayText,
} from "./utils/top-level-helpers";
import {
  getPdfIngestionStatus,
  isPdfIndexingStatusInProgress,
  type PdfIngestionStatus,
} from "./utils/pdf-ingestion-status";
import { SearchResultEntity } from "../search-container/logic";
import {
  type ResultTemplateSettings,
  getResultTemplateSetting,
  isResultTemplateContentType,
} from "@app/common/features/result-templates/types";
import {
  ContentEntity,
  getContentEntityReferenceIds,
  TweetContentEntity,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import { createElement, type MouseEvent, type PointerEvent } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Badge } from "@/features/core/ui/coss/badge";
import { NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID } from "@app/common/features/feature-flags/types";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { useFeatureFlag } from "@/features/core/ui/components/feature-flag";
import { getEntityShareUrl } from "./result-card-references";
import {
  getMobilePlatformFromCurrentWindow,
  getNativeOpenTarget,
  getAiChatUrlForResultCardThread,
  getPrimaryMobileMemexOpenUrl,
  getViewerUrlForResultCardContentId,
  resolveAnnotationMobileMemexOpenTarget,
} from "./utils/mobile-open";
import { getYoutubeVideoId } from "@/features/core/utils/social-media/youtube-media-urls";
import { ResultCardNotesActionIcon } from "./note-presence";
import type { resolveResultCardContentProps } from "./result-card-content-props";
import type { useResultCardShellState } from "./use-result-card-shell-state";
import type { useResultCardEntityContext } from "./use-result-card-entity-context";

export const useResultCardActionContext = ({
  entity,
  resolvedCollapsedTextLines,
  displayContext,
  onEdit,
  resultActions,
  hasDashboardActionSheet,
  passedTagEntitiesById,
  resultCardGlobalLogic,
  contentEntityResolver,
  contentEntitiesById,
  referencesByContentEntityId,
  currentUserId,
  resultTemplateSettings,
  services,
  bgModules,
  notesReferenceCacheKey,
  isObsidianHostedSurface,
  addContentEntitiesToCache,
  getCopyText,
  onCopy,
  logic,
  settingsLogic,
  state,
  emitEvent,
  context,
  canonicalResultContentId,
  uiContext,
  passedSearchResultDateFormat,
}: ReturnType<typeof resolveResultCardContentProps> &
  ReturnType<typeof useResultCardShellState> &
  ReturnType<typeof useResultCardEntityContext>) => {
  const showSelectionBorder = false;
  const shouldRenderMediaBeforeChildren = entity.type === "image";
  const shouldUseSocialMediaTopSpacing =
    entity.type === "twitter"
      ? estimateTweetTextLineCount(
          getTweetDisplayText(entity as TweetContentEntity),
        ) > resolvedCollapsedTextLines
      : entity.type === "reddit" ||
        entity.type === "facebook" ||
        entity.type === "instagram" ||
        entity.type === "tiktok" ||
        entity.type === "linkedin";
  const canShowNotesAction = !(
    displayContext === "dashboard" && entity.type === "chatThread"
  );
  const canUseNamedEntityIndexing = useFeatureFlag(
    NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
  );
  const canEditAnnotation = entity.type === "annotation" && onEdit != null;
  // Notes and chats have no page of their own to annotate, and the reader cannot show images.
  const canShowAnnotateAction =
    resultActions?.annotateResult != null &&
    entity.isFake !== true &&
    entity.type !== "annotation" &&
    entity.type !== "chatThread" &&
    entity.type !== "image";
  const canShowDesktopNotesAction =
    canShowNotesAction && !hasDashboardActionSheet;
  const canShowAssociatedEntitiesAction =
    canShowDesktopNotesAction && canUseNamedEntityIndexing;
  const shouldUseUnsavedActionMenu =
    entity.unsaved === true && displayContext === "dashboard";
  const notesAction = {
    entityType: entity.type,
    isPrivate: entity.type === "annotation" && entity.private === true,
    isUnsaved: shouldUseUnsavedActionMenu,
  };
  // The note presence reaches only these parts, so a change does not render the card.
  const notesActionIcon = (
    <ResultCardNotesActionIcon {...notesAction} size="20px" />
  );
  const pendingPdfImport = (entity as SearchResultEntity).pendingPdfImport;
  const persistedPdfIngestionStatus = getPdfIngestionStatus(entity);
  const resolvedPdfIngestionStatus: PdfIngestionStatus | undefined =
    pendingPdfImport?.status === "failed"
      ? "failed"
      : pendingPdfImport?.status === "uploading"
        ? "pending"
        : persistedPdfIngestionStatus;
  const isPdfUploading =
    entity.type === "pdf" && pendingPdfImport?.status === "uploading";
  const isPdfIndexing =
    entity.type === "pdf" &&
    isPdfIndexingStatusInProgress(resolvedPdfIngestionStatus);
  const isPdfIngestionFailed =
    entity.type === "pdf" && resolvedPdfIngestionStatus === "failed";
  const shouldDisablePdfReferenceActions =
    entity.type === "pdf" && !isPdfUploading && isPdfIndexing;
  const getActionTags = () =>
    passedTagEntitiesById ??
    resultCardGlobalLogic?.plugins.tags.state.tagEntities ??
    {};
  const getActionReferences = () => ({
    contentEntitiesById:
      entity.hasStreamedBrowseDetails && contentEntityResolver != null
        ? contentEntityResolver.getContentEntitiesById()
        : contentEntitiesById,
    referencesByContentEntityId:
      entity.hasStreamedBrowseDetails && contentEntityResolver != null
        ? contentEntityResolver.getReferencesByContentEntityId()
        : referencesByContentEntityId,
  });
  const getTransferInput = () => ({
    userId: currentUserId,
    tagEntitiesById: getActionTags(),
    ...getActionReferences(),
    resultTemplateSettings,
  });
  const resultTemplateContentType = isResultTemplateContentType(entity.type)
    ? entity.type
    : null;
  const resultTemplateSetting =
    resultTemplateContentType != null
      ? getResultTemplateSetting(
          resultTemplateSettings,
          resultTemplateContentType,
        )
      : null;
  const hasCustomResultTemplate =
    resultTemplateSetting?.mode === "custom" &&
    resultTemplateSetting.template.trim().length > 0;
  const getCopyActionContext = () => ({
    services,
    bgModules,
    globalLogic: resultCardGlobalLogic,
    ...getActionReferences(),
    tagEntitiesById: getActionTags(),
    currentUserId,
    notesReferenceCacheKey,
    isObsidianHostedSurface,
    resultTemplateSettings,
    resultTemplateContentType,
    addContentEntitiesToCache,
    getCopyText,
    onCopy,
  });
  const handleCopyAction = (event?: MouseEvent) =>
    logic.handleCopyAction(event, getCopyActionContext());
  const saveResultTemplate = (templates: ResultTemplateSettings) =>
    logic.saveResultTemplate(settingsLogic, templates);
  const copyActionLabel = shouldUseUnsavedActionMenu
    ? "Copy"
    : isObsidianHostedSurface
      ? "Copy for Obsidian"
      : hasCustomResultTemplate
        ? "Copy result"
        : entity.type === "annotation"
          ? "Copy annotation"
          : "Copy URL";
  const isCopying = state.copyState === "running";
  const isAddingToChatGpt = state.addToChatGptState === "running";
  const mobileCopyActionLabel = isCopying
    ? "Copying..."
    : state.hasCopyFeedback
      ? "Copied"
      : copyActionLabel;
  const shouldKeepMobileSheetOpenForCopy = entity.type === "image";
  const shareUrl = getEntityShareUrl({
    entity,
    runtimeConfig: services?.runtimeConfig,
    userId: currentUserId,
    getParentEntity: (id) =>
      contentEntitiesById[id] as ContentEntity | undefined,
    getRelatedContentIds: (id) =>
      getContentEntityReferenceIds(
        referencesByContentEntityId[id]?.contentEntityIds,
      ),
  });
  const youtubeTranscriptVideoId =
    entity.type === "youtube" || entity.type === "youtubeShorts"
      ? (getYoutubeVideoId(entity as YoutubeContentEntity) ??
        (entity as YoutubeContentEntity).external_id ??
        entity.id)
      : null;
  const canShowYoutubeTranscriptAction = youtubeTranscriptVideoId != null;
  const cardAccessibleName =
    "title" in entity &&
    typeof entity.title === "string" &&
    entity.title.trim().length > 0
      ? entity.title
      : undefined;
  const actionMenuAriaLabel = cardAccessibleName
    ? `Actions for ${cardAccessibleName}`
    : "Actions";
  const openYoutubeTranscript = (event?: MouseEvent | PointerEvent) =>
    logic.openYoutubeTranscript(event, {
      videoId: youtubeTranscriptVideoId,
      shareUrl,
      emitEvent,
      events: context?.events,
    });
  const nativeOpenTarget = getNativeOpenTarget({
    entity,
    platform: getMobilePlatformFromCurrentWindow(),
  });
  const openExternallyFromMobileSheet = (event: MouseEvent) =>
    logic.openExternallyFromMobileSheet(event, shareUrl);
  const viewerUrl = getViewerUrlForResultCardContentId(
    canonicalResultContentId,
  );
  const youtubeMobileOpenUrl =
    (entity.type === "youtube" || entity.type === "youtubeShorts") &&
    youtubeTranscriptVideoId != null
      ? `https://www.youtube.com/watch?v=${encodeURIComponent(youtubeTranscriptVideoId)}`
      : null;
  const openPrimaryFromMobileSheet = (event: MouseEvent) => {
    const annotationTarget = resolveAnnotationMobileMemexOpenTarget({
      entity,
      getActionReferences,
      currentUserId,
      runtimeConfig: services!.runtimeConfig,
    });
    logic.openPrimaryFromMobileSheet(event, {
      primaryMobileMemexOpenUrl:
        annotationTarget?.url ??
        getPrimaryMobileMemexOpenUrl({
          entity,
          shareUrl: youtubeMobileOpenUrl ?? shareUrl,
          viewerUrl,
        }),
      webOpenUrl:
        entity.type === "chatThread"
          ? getAiChatUrlForResultCardThread(entity.id)
          : viewerUrl,
      shareUrl,
      youtubeMobileOpenUrl,
      annotationMobileMemexSavedUrl: annotationTarget?.savedUrl,
      annotationMobileMemexSelectorId: annotationTarget?.selectorId,
    });
  };
  const shouldEnableDoubleClick =
    uiContext === "notes" || entity.type === "annotation";
  const searchResultDateFormat = passedSearchResultDateFormat;
  const pdfProgressPill =
    isPdfUploading || shouldDisablePdfReferenceActions ? (
      <Badge
        render={createElement("div")}
        className={cn(
          "shrink-0",
          undefined,
          "cursor-default",
          "",
          undefined,
          undefined,
        )}
      >
        <Spinner className="size-3" />
        {isPdfUploading ? "Uploading" : "Indexing"}
      </Badge>
    ) : null;
  const shouldInstallUnderlyingClickSuppressor =
    hasDashboardActionSheet &&
    (state.isMobileActionSheetOpen || state.isSuppressingUnderlyingClick);
  return {
    showSelectionBorder,
    shouldRenderMediaBeforeChildren,
    shouldUseSocialMediaTopSpacing,
    canShowNotesAction,
    canEditAnnotation,
    canShowAnnotateAction,
    canShowAssociatedEntitiesAction,
    shouldUseUnsavedActionMenu,
    notesAction,
    notesActionIcon,
    pendingPdfImport,
    isPdfUploading,
    isPdfIngestionFailed,
    shouldDisablePdfReferenceActions,
    getTransferInput,
    resultTemplateContentType,
    handleCopyAction,
    saveResultTemplate,
    isCopying,
    isAddingToChatGpt,
    mobileCopyActionLabel,
    shouldKeepMobileSheetOpenForCopy,
    shareUrl,
    canShowYoutubeTranscriptAction,
    cardAccessibleName,
    actionMenuAriaLabel,
    openYoutubeTranscript,
    nativeOpenTarget,
    openExternallyFromMobileSheet,
    openPrimaryFromMobileSheet,
    shouldEnableDoubleClick,
    searchResultDateFormat,
    pdfProgressPill,
    shouldInstallUnderlyingClickSuppressor,
  };
};
