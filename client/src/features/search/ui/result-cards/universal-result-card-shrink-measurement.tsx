import type { NormalizedContentReferences } from "@/features/global-ui-state/types";
import type {
  ResultCardShrinkMode,
  UniversalResultCardResolvedProps,
} from "./result-card-types";
import {
  type ResultCardAnnotationHydrationState,
  type SearchResultPreviewMode,
  getAnnotationEditorReferenceIds,
  getAnnotationReferencedContentMeasurementKey,
  mergeReferenceIds,
} from "./utils/top-level-helpers";
import type { ResultCardViewMode } from "./logic-state";
import { SearchResultEntity } from "../search-container/logic";
import { SearchSnippet } from "../search-container/search-logic-types";
import {
  ContentEntity,
  getContentEntityReferenceIds,
} from "@app/common/features/page-interactions/types";
import { type ReactNode } from "react";
import { resolveEntityFromCache } from "./logic";

export const getUniversalResultCardShrinkMeasurementKey = ({
  entity,
  referencesByContentEntityId,
  contentEntitiesById,
  annotationHydrationState,
  previewMode,
  viewMode,
  query,
  media,
  shrinkMode,
  props,
  snippets,
}: {
  entity: SearchResultEntity;
  referencesByContentEntityId: {
    [contentEntityId: string]: NormalizedContentReferences;
  };
  contentEntitiesById: { [x: string]: ContentEntity };
  annotationHydrationState: ResultCardAnnotationHydrationState | undefined;
  previewMode: SearchResultPreviewMode;
  viewMode: ResultCardViewMode | undefined;
  query: string;
  media: ReactNode;
  shrinkMode: ResultCardShrinkMode;
  props: UniversalResultCardResolvedProps;
  snippets: SearchSnippet[] | undefined;
}) => {
  const annotationShrinkReferenceIds =
    entity.type === "annotation"
      ? mergeReferenceIds(
          getContentEntityReferenceIds(
            referencesByContentEntityId[entity.id]?.contentEntityIds,
          ),
          getAnnotationEditorReferenceIds(entity.content),
        )
      : [];
  const hasUnresolvedAnnotationShrinkReference =
    entity.type === "annotation" &&
    annotationShrinkReferenceIds.some(
      (referenceId) =>
        resolveEntityFromCache(contentEntitiesById, referenceId) == null,
    );
  const annotationReferenceMeasurementKey =
    entity.type === "annotation"
      ? getAnnotationReferencedContentMeasurementKey({
          inlineReferenceIds: annotationShrinkReferenceIds,
          relatedContentIds: annotationShrinkReferenceIds,
        })
      : "";
  const shrinkMeasurementHydrationKey =
    entity.type === "annotation" ? "" : (annotationHydrationState ?? "");
  const shrinkMeasurementKey = [
    entity.id,
    entity.type,
    entity.updated_at ?? "",
    previewMode,
    viewMode ?? "",
    query.trim(),
    media == null ? "no-media" : "media",
    shrinkMode,
    props.widthMeasurementKey ?? "",
    shrinkMeasurementHydrationKey,
    annotationReferenceMeasurementKey,
    (snippets ?? []).join("\u001f"),
  ].join("|");
  return { shrinkMeasurementKey };
};
