import type { ResultCardHeightChangeHandler } from "./result-card-types";
import type { ResultCardLogicState } from "./logic-state";
import type { ResultCardActions, ResultCardViewMode } from "./logic-state";
import { SearchResultEntity } from "../search-container/logic";
import { TagEntity } from "@app/common/features/page-interactions/types";
import { ResultCardTagPillSkeleton } from "../content-types/result-card-skeletons";
import {
  emptyResultTagStore,
  ResultCardTagPills,
  type ResultCardObservedState,
} from "./result-card-observer-and-tags";
import { createElement, type ReactNode } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Badge } from "@/features/core/ui/coss/badge";
import { buildResultCardStatusPills } from "./result-card-status-pills";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { TagPillGroup } from "@/features/core/ui/components/tag-picker-pill-list";
import { ExtUIContextType } from "@/features/core/live/ui/types";
import { ResultCardShellLogic } from "./result-card-shell-logic";

export const buildResultCardTagsSection = ({
  entity,
  observedState,
  uploadState,
  isPdfIngestionFailed,
  pendingPdfImport,
  pdfProgressPill,
  isPdfUploading,
  hasMedia,
  viewMode,
  shouldRenderDatePill,
  shouldUsePublishedDate,
  publishedAt,
  tooltip,
  formattedSearchResultDate,
  resultTagIds,
  hideMetadataFooter,
  resultCardGlobalLogic,
  passedTagEntitiesById,
  effectiveDisableActions,
  logic,
  resultActions,
  state,
  heightMeasurementKey,
  onResultCardHeightMayChange,
  widthMeasurementKey,
  isAutoTagging,
  hasAutoTaggingFailure,
  hasActiveLibraryAutoTaggingRules,
  beforeTags,
}: {
  entity: SearchResultEntity;
  observedState: ResultCardObservedState;
  uploadState: SearchResultEntity["pendingImageUpload"];
  isPdfIngestionFailed: boolean;
  pendingPdfImport: SearchResultEntity["pendingPdfImport"];
  pdfProgressPill: ReactNode | null;
  isPdfUploading: boolean;
  hasMedia: boolean;
  viewMode: ResultCardViewMode | undefined;
  shouldRenderDatePill: boolean;
  shouldUsePublishedDate: boolean;
  publishedAt: number | undefined;
  tooltip: string | undefined;
  formattedSearchResultDate: string;
  resultTagIds: string[];
  hideMetadataFooter: boolean;
  resultCardGlobalLogic: ExtUIContextType["globalLogic"] | undefined;
  passedTagEntitiesById: Record<string, TagEntity> | undefined;
  effectiveDisableActions: boolean | undefined;
  logic: ResultCardShellLogic;
  resultActions: ResultCardActions | undefined;
  state: ResultCardLogicState;
  heightMeasurementKey: string | undefined;
  onResultCardHeightMayChange: ResultCardHeightChangeHandler | undefined;
  widthMeasurementKey: number | undefined;
  isAutoTagging: boolean;
  hasAutoTaggingFailure: boolean;
  hasActiveLibraryAutoTaggingRules: boolean;
  beforeTags: ReactNode;
}) => {
  const shouldShowPendingImportSkeleton =
    entity.isFake === true &&
    entity.fakeType === "pending-search-entry" &&
    entity.pendingSearchEntryDisplay === "placeholder" &&
    entity.pendingSearchEntryLoadState === "running";
  const isEntitySaving = observedState.isSavingEntity === true;
  const isCardSaving = shouldShowPendingImportSkeleton || isEntitySaving;
  const isPendingPlaceholderRow =
    entity.isFake === true && entity.fakeType === "pending-search-entry";
  const { uploadStatusPill, savingStatusPill, datePill } =
    buildResultCardStatusPills({
      uploadState,
      isPdfIngestionFailed,
      pdfFailureMessage: pendingPdfImport?.errorMessage,
      pdfProgressPill,
      isPdfUploading,
      isCardSaving,
      isOverMedia: hasMedia && viewMode !== "list",
      shouldRenderDatePill,
      shouldUsePublishedDate,
      publishedAt,
      createdAt: entity.created_at,
      tooltip,
      formattedSearchResultDate,
    });
  const renderedTagPills =
    resultTagIds.length > 0 && !hideMetadataFooter ? (
      <ResultCardTagPills
        tagStore={resultCardGlobalLogic?.plugins.tags ?? emptyResultTagStore}
        passedTagEntitiesById={passedTagEntitiesById}
        resultTagIds={resultTagIds}
        isBrowseResult={entity.hasStreamedBrowseDetails === true}
        isGrid={viewMode === "grid"}
        contentId={entity.id}
        effectiveDisableActions={effectiveDisableActions}
        logic={logic}
        resultActions={resultActions}
        hoveringTagId={state.hoveringTagId}
        heightMeasurementKey={heightMeasurementKey}
        onResultCardHeightMayChange={onResultCardHeightMayChange}
        widthMeasurementKey={widthMeasurementKey}
      />
    ) : null;
  const autoTaggingPill = isAutoTagging ? (
    <Badge
      role="status"
      aria-live="polite"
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
      <span>Auto-tagging</span>
    </Badge>
  ) : hasAutoTaggingFailure ? (
    <Badge
      role="status"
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
      {"Auto-tagging failed"}
    </Badge>
  ) : null;
  const shouldShowPendingTagsSkeleton =
    hasActiveLibraryAutoTaggingRules &&
    !hideMetadataFooter &&
    !isAutoTagging &&
    !hasAutoTaggingFailure &&
    (shouldShowPendingImportSkeleton ||
      (isEntitySaving && resultTagIds.length === 0));
  const pendingTagsSkeleton = shouldShowPendingTagsSkeleton ? (
    <ResultCardTagPillSkeleton testId="pending-import-tags-skeleton" />
  ) : null;
  const tagPills =
    beforeTags != null ||
    uploadStatusPill != null ||
    autoTaggingPill != null ||
    renderedTagPills != null ||
    pendingTagsSkeleton != null ? (
      <>
        {beforeTags}
        {uploadStatusPill}
        {autoTaggingPill}
        {renderedTagPills}
        {pendingTagsSkeleton}
      </>
    ) : null;
  const tagsElement =
    !hideMetadataFooter && tagPills ? (
      <div
        className={cn(
          "f3-TagsFooterContent w-full box-border flex items-end justify-between gap-2",
        )}
      >
        <TagPillGroup className="flex flex-wrap items-center gap-1 min-w-0">
          {tagPills}
        </TagPillGroup>
      </div>
    ) : null;
  return {
    isCardSaving,
    isPendingPlaceholderRow,
    savingStatusPill,
    datePill,
    shouldShowPendingTagsSkeleton,
    tagsElement,
  };
};
