import { jsonObject } from "./annotation-content";
import {
  MEMEX_V1_FIREBASE_PROJECT_ID,
  type MemexV1DryRunReport,
  type MemexV1ProjectedContent,
  type MemexV1Projection,
} from "./contracts";

export function selectRepresentativeProjection(
  projection: MemexV1Projection,
  maxPerContentType = 2,
): MemexV1Projection {
  const selectedContent: MemexV1ProjectedContent[] = [];
  const selectedSourceIds = new Set<string>();
  const counts = new Map<string, number>();
  const includeContent = (item: MemexV1ProjectedContent): void => {
    if (selectedSourceIds.has(item.sourceId)) return;
    selectedContent.push(item);
    selectedSourceIds.add(item.sourceId);
  };
  for (const item of projection.content) {
    const count = counts.get(item.contentType) ?? 0;
    if (count >= maxPerContentType) continue;
    counts.set(item.contentType, count + 1);
    includeContent(item);
  }
  const contentBySourceId = new Map(
    projection.content.map((item) => [item.sourceId, item]),
  );
  for (const tagKind of ["tag", "list"] as const) {
    const relationship = projection.contentTagRelationships.find((candidate) =>
      projection.tags.some(
        (tag) => tag.id === candidate.tagId && tag.kind === tagKind,
      ),
    );
    const item = relationship
      ? contentBySourceId.get(relationship.contentSourceId)
      : null;
    if (item) includeContent(item);
  }
  const selectedContentIds = new Set(
    selectedContent.map((item) => item.contentId),
  );
  const selectedAnnotations = projection.annotations
    .filter((annotation) => selectedContentIds.has(annotation.parentContentId))
    .slice(0, 4);
  const selectedAnnotationIds = new Set(
    selectedAnnotations.map((annotation) => annotation.id),
  );
  const contentTagRelationships = projection.contentTagRelationships.filter(
    (relationship) => selectedSourceIds.has(relationship.contentSourceId),
  );
  const annotationTagRelationships =
    projection.annotationTagRelationships.filter((relationship) =>
      selectedAnnotationIds.has(relationship.annotationId),
    );
  const selectedTagIds = new Set([
    ...contentTagRelationships.map((relationship) => relationship.tagId),
    ...annotationTagRelationships.map((relationship) => relationship.tagId),
  ]);
  return {
    ...projection,
    content: selectedContent,
    annotations: selectedAnnotations,
    tags: projection.tags.filter((tag) => selectedTagIds.has(tag.id)),
    contentTagRelationships,
    annotationTagRelationships,
  };
}

export function buildMemexV1DryRunReport(
  projection: MemexV1Projection,
): MemexV1DryRunReport {
  const structuralErrors: string[] = [];
  const contentIds = new Set(projection.content.map((item) => item.contentId));
  const libraryIds = new Set(projection.content.map((item) => item.libraryId));
  const tagIds = new Set(projection.tags.map((item) => item.id));
  for (const item of projection.content) {
    if (!item.url || !item.normalizedUrl || !item.externalId) {
      structuralErrors.push(`content:${item.sourceId}:missing-identity`);
    }
    if (Date.parse(item.sourceCreatedAt) >= Date.parse("2025-10-01")) {
      structuralErrors.push(`content:${item.sourceId}:not-historical`);
    }
  }
  for (const relationship of projection.contentTagRelationships) {
    if (
      !contentIds.has(relationship.contentId) ||
      !libraryIds.has(relationship.libraryId) ||
      !tagIds.has(relationship.tagId)
    ) {
      structuralErrors.push("content-tag:unresolved-target");
    }
  }
  for (const annotation of projection.annotations) {
    if (!contentIds.has(annotation.parentContentId)) {
      structuralErrors.push(`annotation:${annotation.sourceId}:missing-parent`);
    }
    if (annotation.selector) {
      const metadata = jsonObject(annotation.selector.metadata);
      if (
        metadata?.selector_type !== "text_selector" ||
        typeof metadata.quote !== "string"
      ) {
        structuralErrors.push(
          `annotation:${annotation.sourceId}:invalid-selector`,
        );
      }
    }
  }
  const dates = projection.content.map((item) =>
    Date.parse(item.sourceCreatedAt),
  );
  const representativeContentTypes = Object.fromEntries(
    [...new Set(projection.content.map((item) => item.contentType))]
      .sort()
      .map((type) => [
        type,
        projection.content.filter((item) => item.contentType === type).length,
      ]),
  );
  return {
    sourceProjectId: MEMEX_V1_FIREBASE_PROJECT_ID,
    sourceReadCounts: projection.sourceReadCounts,
    excludedCollectionReadCount: 0,
    projectedCounts: {
      savedByMetadata: projection.content.length,
      content: projection.content.length,
      tags: projection.tags.length,
      annotations: projection.annotations.length,
      contentTagRelationships: projection.contentTagRelationships.length,
      annotationTagRelationships: projection.annotationTagRelationships.length,
    },
    representativeContentTypes,
    historicalDateRange:
      dates.length > 0
        ? {
            min: new Date(Math.min(...dates)).toISOString(),
            max: new Date(Math.max(...dates)).toISOString(),
          }
        : null,
    relationshipCoverage: {
      contentTags: projection.contentTagRelationships.some((relationship) =>
        projection.tags.some(
          (tag) => tag.id === relationship.tagId && tag.kind === "tag",
        ),
      ),
      listTags: projection.contentTagRelationships.some((relationship) =>
        projection.tags.some(
          (tag) => tag.id === relationship.tagId && tag.kind === "list",
        ),
      ),
      annotations: projection.annotations.length > 0,
      selectors: projection.annotations.some(
        (annotation) => annotation.selector != null,
      ),
    },
    skipped: projection.skipped,
    structuralErrors: [...new Set(structuralErrors)].slice(0, 100),
  };
}
