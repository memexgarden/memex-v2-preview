import { Effect } from "effect";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import { attempt } from "../../core/utils/attempt";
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

export function runRepresentativeContentSample(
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
    | "activity"
  >,
  runId: string,
  options: MemexV1SampleMigrationOptions = {},
): Effect.Effect<MemexV1SampleMigrationResult, unknown> {
  return Effect.gen(function* () {
    const run = yield* readPostgrestEffect((signal) =>
      context.db
        .from("user_data_migration_runs")
        .select(
          "id, legacy_firebase_uid, destination_user_id, consecutive_failures, status",
        )
        .eq("id", runId)
        .abortSignal(signal)
        .single(),
    );
    if (!["completed", "failed"].includes(run.status)) {
      return yield* Effect.fail(
        new Error("Sample migration requires a terminal migration run"),
      );
    }

    const snapshot = yield* attempt(() =>
      context.source.readSnapshot(run.legacy_firebase_uid),
    );
    const fullProjection = yield* attempt(() =>
      projectMemexV1Snapshot({
        snapshot,
        destinationUserId: run.destination_user_id,
      }),
    );
    const {
      preferredAnnotatedWeb,
      selectedAnnotation,
      selectedByType,
      selectedContent,
      contentTagRelationships,
      sampleProjection,
    } = yield* attempt((signal) =>
      selectRepresentativeContent(context, {
        run,
        fullProjection,
        preferredSourceIds: options.preferredSourceIds,
        signal,
      }),
    );

    context.progress.completedContent = new Map();
    context.progress.completedAnnotations = new Set();
    context.progress.itemFailures = new Map();
    context.progress.requests.clear();
    context.progress.pendingCheckpoints.clear();
    const failedContent: MemexV1SampleMigrationResult["failedContent"] = [];
    const resolvedContentIds = context.progress.completedContent;
    for (const item of selectedContent) {
      yield* persistContent(context, {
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
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            failedContent.push({
              sourceContentType: item.sourceContentType,
              contentType: item.contentType,
              sourceId: item.sourceId,
              url: item.url,
              message: getMigrationErrorMessage(error),
            });
          }),
        ),
      );
    }

    const resolvedTagIds = yield* persistTags(context, {
      run,
      projection: sampleProjection,
    });
    yield* persistContentTagRelationships(context, {
      run,
      projection: sampleProjection,
      resolvedTagIds,
      resolvedContentIds,
    });

    let annotationFailure: string | null = null;
    if (resolvedContentIds.has(selectedAnnotation.parentContentId)) {
      const annotationFailures = yield* persistAnnotations(context, {
        run,
        projection: sampleProjection,
        resolvedTagIds,
        resolvedContentIds,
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
      const [entity, libraryEntry, processing] = yield* Effect.all(
        [
          readPostgrestEffect((signal) =>
            context.db
              .from("content_entities")
              .select("id, created_at, metadata")
              .eq("id", contentId)
              .abortSignal(signal)
              .single(),
          ),
          readPostgrestEffect((signal) =>
            context.db
              .from("user_content_entities")
              .select("id, created_at")
              .eq("user_id", run.destination_user_id)
              .eq("content_id", contentId)
              .abortSignal(signal)
              .single(),
          ),
          readPostgrestEffect((signal) =>
            context.db
              .from("content_processing_requests")
              .select("overall_status")
              .eq("content_entity_id", contentId)
              .order("created_at", { ascending: false })
              .limit(1)
              .abortSignal(signal)
              .maybeSingle(),
          ),
        ],
        { concurrency: "unbounded" },
      );

      const entityMetadata = entity.metadata as Record<string, unknown>;
      importedContent.push({
        sourceContentType: item.sourceContentType,
        contentType: item.contentType,
        sourceId: item.sourceId,
        contentId,
        libraryId: libraryEntry.id,
        url: item.url,
        legacyCreatedAt: item.sourceCreatedAt,
        storedCreatedAt: entity.created_at,
        libraryCreatedAt: libraryEntry.created_at,
        title:
          typeof entityMetadata.title === "string"
            ? entityMetadata.title
            : null,
        previewImageUrl:
          typeof entityMetadata.image_url === "string"
            ? entityMetadata.image_url
            : null,
        expectedPreviewImageUrl:
          preferredAnnotatedWeb?.item.contentId === item.contentId
            ? preferredAnnotatedWeb.expectedPreviewImageUrl
            : null,
        processingStatus: processing?.overall_status ?? null,
        importedTagCount: contentTagRelationships.filter(
          (relationship) =>
            relationship.contentId === item.contentId &&
            resolvedTagIds.has(relationship.tagId),
        ).length,
      });
    }

    const readMetadata = (contentId: string) =>
      readPostgrestEffect((signal) =>
        context.db
          .from("content_entities")
          .select("metadata")
          .eq("id", contentId)
          .abortSignal(signal)
          .single(),
      ).pipe(Effect.map(({ metadata }) => metadata as Record<string, unknown>));
    const relationshipIds = [
      selectedAnnotation.id,
      selectedAnnotation.selector?.id,
    ].filter((value): value is string => value != null);
    const annotationMetadata = annotationFailure
      ? undefined
      : yield* readMetadata(selectedAnnotation.id);
    const selectorMetadata =
      !annotationFailure && selectedAnnotation.selector
        ? yield* readMetadata(selectedAnnotation.selector.id)
        : undefined;
    const relationships = annotationFailure
      ? []
      : yield* readPostgrestEffect((signal) =>
          context.db
            .from("content_entities_relationships")
            .select("source_id, target_id, relationship_type")
            .in("source_id", relationshipIds)
            .abortSignal(signal),
        );
    const annotationContent = annotationMetadata?.content;
    const selectorContent = selectorMetadata?.content;
    const canonicalParentContentId = resolvedContentIds.get(
      selectedAnnotation.parentContentId,
    );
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
                      relationship.target_id ===
                        selectedAnnotation.selector?.id,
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
  });
}
