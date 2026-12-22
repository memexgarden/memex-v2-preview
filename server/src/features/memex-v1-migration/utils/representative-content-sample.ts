import { runBoundaryEffect } from "../../core/handlers/handler-effect";
import { persistAnnotations } from "./annotation-import";
import { persistContent } from "./content-import";
import { getMigrationErrorMessage } from "./migration-error-message";
import type { MigrationWorkerContext } from "./migration-worker-context";
import { projectMemexV1Snapshot } from "./projection";
import { selectRepresentativeContent } from "./representative-content-selection";
import { persistContentTagRelationships, persistTags } from "./tag-import";

function containsNodeType(value: unknown, type: string): boolean {
  if (!value || typeof value !== "object") return false;
  if (!Array.isArray(value) && "type" in value && value.type === type) {
    return true;
  }
  return Object.values(value).some((child) => containsNodeType(child, type));
}

export type MemexV1SampleMigrationResult = {
  availableContentTypes: string[];
  importedContent: Array<{
    sourceContentType: string;
    contentType: string;
    sourceId: string;
    contentId: string;
    libraryId: string;
    url: string;
    legacyCreatedAt: string;
    storedCreatedAt: string;
    libraryCreatedAt: string;
    title: string | null;
    previewImageUrl: string | null;
    expectedPreviewImageUrl: string | null;
    processingStatus: string | null;
    importedTagCount: number;
  }>;
  failedContent: Array<{
    sourceContentType: string;
    contentType: string;
    sourceId: string;
    url: string;
    message: string;
  }>;
  importedTagCount: number;
  annotation: {
    sourceId: string;
    annotationId: string;
    selectorId: string | null;
    parentContentId: string;
    hasComment: boolean;
    hasHighlight: boolean;
    annotationHasReferenceBlock: boolean;
    annotationContainsRawHtml: boolean;
    selectorHasFormattedContent: boolean;
    annotationReferencesSelector: boolean;
    selectorReferencesParent: boolean;
  } | null;
  annotationFailure: string | null;
};

export type MemexV1SampleMigrationOptions = {
  preferredSourceIds?: Partial<Record<string, string>>;
};

export async function runRepresentativeContentSample(
  context: Pick<
    MigrationWorkerContext,
    | "db"
    | "source"
    | "contentPipeline"
    | "progressStorage"
    | "backendContext"
    | "backendSentry"
    | "createFunctionDeps"
    | "progress"
    | "lease"
  >,
  runId: string,
  options: MemexV1SampleMigrationOptions = {},
): Promise<MemexV1SampleMigrationResult> {
  const { data: run, error: runError } = await context.db
    .from("user_data_migration_runs")
    .select(
      "id, legacy_firebase_uid, destination_user_id, consecutive_failures, status, lease_owner, lease_expires_at",
    )
    .eq("id", runId)
    .single();
  if (runError) throw runError;
  if (!["completed", "failed"].includes(run.status)) {
    throw new Error("Sample migration requires a terminal migration run");
  }
  if (
    run.lease_owner &&
    run.lease_expires_at &&
    Date.parse(run.lease_expires_at) > Date.now()
  ) {
    throw new Error("Sample migration requires an unleased migration run");
  }

  const snapshot = await context.source.readSnapshot(run.legacy_firebase_uid);
  const fullProjection = await projectMemexV1Snapshot({
    snapshot,
    destinationUserId: run.destination_user_id,
  });
  const {
    preferredAnnotatedWeb,
    selectedAnnotation,
    selectedByType,
    selectedContent,
    contentTagRelationships,
    sampleProjection,
  } = await selectRepresentativeContent(context, {
    run,
    fullProjection,
    preferredSourceIds: options.preferredSourceIds,
  });

  context.progress.completedContent = new Map();
  context.progress.completedAnnotations = new Set();
  context.progress.itemFailures = new Map();
  context.progress.requests.clear();
  context.progress.pendingCheckpoints.clear();
  const failedContent: MemexV1SampleMigrationResult["failedContent"] = [];
  const resolvedContentIds = context.progress.completedContent;
  for (const item of selectedContent) {
    try {
      await runBoundaryEffect(
        persistContent(context, {
          run,
          projection: {
            ...sampleProjection,
            content: [item],
            contentTagRelationships: contentTagRelationships.filter(
              (relationship) => relationship.contentId === item.contentId,
            ),
            annotations: [],
            annotationTagRelationships: [],
          },
          workerId: null,
        }),
      );
    } catch (error) {
      failedContent.push({
        sourceContentType: item.sourceContentType,
        contentType: item.contentType,
        sourceId: item.sourceId,
        url: item.url,
        message: getMigrationErrorMessage(error),
      });
    }
  }

  const resolvedTagIds = await persistTags(context, {
    run,
    projection: sampleProjection,
    workerId: null,
  });
  await persistContentTagRelationships(context, {
    run,
    projection: sampleProjection,
    resolvedTagIds,
    resolvedContentIds,
    workerId: null,
  });

  let annotationFailure: string | null = null;
  if (resolvedContentIds.has(selectedAnnotation.parentContentId)) {
    const annotationFailures = await persistAnnotations(context, {
      run,
      projection: sampleProjection,
      resolvedTagIds,
      resolvedContentIds,
      workerId: null,
      options: { continueOnError: true },
    });
    annotationFailure = annotationFailures[0]?.message ?? null;
  } else {
    annotationFailure = "The annotation parent content failed to import";
  }

  const importedContent: MemexV1SampleMigrationResult["importedContent"] = [];
  for (const item of selectedContent) {
    const contentId = resolvedContentIds.get(item.contentId);
    if (!contentId) continue;
    const [entityResult, libraryResult, processingResult] = await Promise.all([
      context.db
        .from("content_entities")
        .select("id, created_at, metadata")
        .eq("id", contentId)
        .single(),
      context.db
        .from("user_content_entities")
        .select("id, created_at")
        .eq("user_id", run.destination_user_id)
        .eq("content_id", contentId)
        .single(),
      context.db
        .from("content_processing_requests")
        .select("overall_status")
        .eq("content_entity_id", contentId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (entityResult.error) throw entityResult.error;
    if (libraryResult.error) throw libraryResult.error;
    if (processingResult.error) throw processingResult.error;

    const entityMetadata = entityResult.data.metadata as Record<
      string,
      unknown
    >;
    importedContent.push({
      sourceContentType: item.sourceContentType,
      contentType: item.contentType,
      sourceId: item.sourceId,
      contentId,
      libraryId: libraryResult.data.id,
      url: item.url,
      legacyCreatedAt: item.sourceCreatedAt,
      storedCreatedAt: entityResult.data.created_at,
      libraryCreatedAt: libraryResult.data.created_at,
      title:
        typeof entityMetadata.title === "string" ? entityMetadata.title : null,
      previewImageUrl:
        typeof entityMetadata.image_url === "string"
          ? entityMetadata.image_url
          : null,
      expectedPreviewImageUrl:
        preferredAnnotatedWeb?.item.contentId === item.contentId
          ? preferredAnnotatedWeb.expectedPreviewImageUrl
          : null,
      processingStatus: processingResult.data?.overall_status ?? null,
      importedTagCount: contentTagRelationships.filter(
        (relationship) =>
          relationship.contentId === item.contentId &&
          resolvedTagIds.has(relationship.tagId),
      ).length,
    });
  }

  const annotationResult = annotationFailure
    ? null
    : await context.db
        .from("content_entities")
        .select("metadata")
        .eq("id", selectedAnnotation.id)
        .single();
  if (annotationResult?.error) throw annotationResult.error;
  const selectorResult =
    !annotationFailure && selectedAnnotation.selector
      ? await context.db
          .from("content_entities")
          .select("metadata")
          .eq("id", selectedAnnotation.selector.id)
          .single()
      : null;
  if (selectorResult?.error) throw selectorResult.error;
  const relationshipIds = [
    selectedAnnotation.id,
    selectedAnnotation.selector?.id,
  ].filter((value): value is string => value != null);
  const relationshipResult = annotationFailure
    ? null
    : await context.db
        .from("content_entities_relationships")
        .select("source_id, target_id, relationship_type")
        .in("source_id", relationshipIds);
  if (relationshipResult?.error) throw relationshipResult.error;

  const annotationMetadata = annotationResult?.data.metadata as
    Record<string, unknown> | undefined;
  const selectorMetadata = selectorResult?.data.metadata as
    Record<string, unknown> | undefined;
  const annotationContent = annotationMetadata?.content;
  const selectorContent = selectorMetadata?.content;
  const canonicalParentContentId = resolvedContentIds.get(
    selectedAnnotation.parentContentId,
  );
  const relationships = relationshipResult?.data ?? [];
  return {
    availableContentTypes: [...selectedByType.keys()].sort(),
    importedContent,
    failedContent,
    importedTagCount: resolvedTagIds.size,
    annotation:
      annotationFailure || !canonicalParentContentId
        ? null
        : {
            sourceId: selectedAnnotation.sourceId,
            annotationId: selectedAnnotation.id,
            selectorId: selectedAnnotation.selector?.id ?? null,
            parentContentId: canonicalParentContentId,
            hasComment: Boolean(selectedAnnotation.comment),
            hasHighlight: Boolean(selectedAnnotation.selector),
            annotationHasReferenceBlock: containsNodeType(
              annotationContent,
              "memex-reference",
            ),
            annotationContainsRawHtml:
              typeof annotationContent === "string" ||
              /<\/?(?:div|span|p)\b/i.test(
                JSON.stringify(annotationContent ?? ""),
              ),
            selectorHasFormattedContent:
              containsNodeType(selectorContent, "paragraph") &&
              containsNodeType(selectorContent, "text"),
            annotationReferencesSelector: selectedAnnotation.selector
              ? relationships.some(
                  (relationship) =>
                    relationship.source_id === selectedAnnotation.id &&
                    relationship.target_id === selectedAnnotation.selector?.id,
                )
              : true,
            selectorReferencesParent: selectedAnnotation.selector
              ? relationships.some(
                  (relationship) =>
                    relationship.source_id ===
                      selectedAnnotation.selector?.id &&
                    relationship.target_id === canonicalParentContentId,
                )
              : true,
          },
    annotationFailure,
  };
}
