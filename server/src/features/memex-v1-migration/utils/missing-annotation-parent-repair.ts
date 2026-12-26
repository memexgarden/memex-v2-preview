import { Effect } from "effect";
import { createHash } from "node:crypto";
import { readPostgrestEffect } from "../../core/storage/backend-read-query";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { persistAnnotations } from "./annotation-import";
import { persistContent } from "./content-import";
import type { MemexV1Projection } from "./contracts";
import { earliestContentItems } from "./memex-v1-migration-worker-helpers";
import {
  ignorePendingContent,
  MIGRATION_SAVE_CONCURRENCY,
} from "./migration-item-save";
import { loadProgress, loadRequests } from "./migration-progress";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";
import { projectMemexV1Snapshot } from "./projection";
import { persistTags } from "./tag-import";
import { loadUserOwnedContentIds } from "./user-owned-content-ids";

export type MemexV1MissingAnnotationParentRepairResult = {
  runId: string;
  dryRun: boolean;
  targetAnnotations: number;
  uniqueParentContentItems: number;
  parentContentAlreadyAvailable: number;
  parentContentToImport: number;
  parentContentImported: number;
  parentContentFailed: number;
  parentContentPending: number;
  annotationsRetried: number;
  annotationsSucceeded: number;
  annotationsFailed: number;
  annotationsPending: number;
  annotationsBlockedByParent: number;
  contentTypes: Record<string, number>;
  planHash: string;
};

export type MemexV1MissingAnnotationParentRepairOptions = {
  dryRun?: boolean;
  expectedPlanHash?: string;
  parentContentIds?: string[];
};

export function repairMissingAnnotationParents(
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
  options: MemexV1MissingAnnotationParentRepairOptions = {},
): Effect.Effect<MemexV1MissingAnnotationParentRepairResult, unknown> {
  return Effect.gen(function* () {
    if (options.parentContentIds?.length === 0) {
      return yield* Effect.fail(
        new Error("Parent content selection must not be empty"),
      );
    }
    const requestedParentIds = options.parentContentIds
      ? new Set(options.parentContentIds)
      : null;
    const data = yield* readPostgrestEffect((signal) =>
      context.db
        .from("user_data_migration_runs")
        .select(
          "id, legacy_firebase_uid, destination_user_id, consecutive_failures, status, stage",
        )
        .eq("id", runId)
        .abortSignal(signal)
        .single(),
    );
    const run = data as MigrationRun;
    if (run.status !== "completed" || run.stage !== "completed") {
      return yield* Effect.fail(
        new Error("Missing-parent repair requires a completed migration run"),
      );
    }

    const missingParentErrorPrefix =
      "Could not resolve migrated content for annotation ";
    yield* loadProgress(context, run.id);
    const failedAnnotationRequests = [
      ...context.progress.requests.entries(),
    ].filter(
      ([, request]) =>
        request.migration_item_kind === "annotation" &&
        request.migration_error?.startsWith(missingParentErrorPrefix),
    );
    const snapshot = yield* attempt(() =>
      context.source.readSnapshot(run.legacy_firebase_uid),
    );
    const projection = yield* attempt(() =>
      projectMemexV1Snapshot({
        snapshot,
        destinationUserId: run.destination_user_id,
      }),
    );
    const projectedAnnotations = new Map(
      projection.annotations.map((annotation) => [annotation.id, annotation]),
    );
    const verifiedFailedAnnotations = yield* attemptSync(() =>
      failedAnnotationRequests.map(([itemId, request]) => {
        const annotation = projectedAnnotations.get(itemId);
        if (
          !annotation ||
          request.migration_error !==
            `${missingParentErrorPrefix}${annotation.sourceId}`
        ) {
          throw new Error(
            `Could not verify failed annotation ${itemId} against the V1 snapshot; no repair was started`,
          );
        }
        return annotation;
      }),
    );
    const failedAnnotations = requestedParentIds
      ? verifiedFailedAnnotations.filter((annotation) =>
          requestedParentIds.has(annotation.parentContentId),
        )
      : verifiedFailedAnnotations;
    const contentById = new Map(
      earliestContentItems(projection.content).map((item) => [
        item.contentId,
        item,
      ]),
    );
    const targetParentIds = new Set(
      failedAnnotations.map((annotation) => annotation.parentContentId),
    );
    const parentItems = yield* attemptSync(() =>
      [...targetParentIds].map((contentId) => {
        const item = contentById.get(contentId);
        if (!item) {
          throw new Error(
            `Could not find V1 root content ${contentId}; no repair was started`,
          );
        }
        return item;
      }),
    );
    const mappedParentIds = parentItems.flatMap((item) => {
      const id = context.progress.completedContent.get(item.contentId);
      return id ? [id] : [];
    });
    const ownedContentIds = yield* loadUserOwnedContentIds(context, {
      userId: run.destination_user_id,
      contentIds: [...targetParentIds, ...mappedParentIds],
    });
    const resolvedParentIds = new Map<string, string>();
    const parentItemsToImport: typeof parentItems = [];
    for (const item of parentItems) {
      const mappedId = context.progress.completedContent.get(item.contentId);
      if (mappedId && ownedContentIds.has(mappedId)) {
        resolvedParentIds.set(item.contentId, mappedId);
      } else if (ownedContentIds.has(item.contentId)) {
        resolvedParentIds.set(item.contentId, item.contentId);
      } else {
        context.progress.completedContent.delete(item.contentId);
        parentItemsToImport.push(item);
      }
    }
    const contentTypes = parentItemsToImport.reduce<Record<string, number>>(
      (counts, item) => {
        counts[item.contentType] = (counts[item.contentType] ?? 0) + 1;
        return counts;
      },
      {},
    );
    const planHash = createHash("sha256")
      .update(
        JSON.stringify({
          runId,
          annotationIds: failedAnnotations
            .map((annotation) => annotation.id)
            .sort(),
          parents: parentItems
            .map((item) => [item.contentId, item.sourceId, item.url])
            .sort(([left], [right]) =>
              String(left).localeCompare(String(right)),
            ),
          parentContentIdsToImport: parentItemsToImport
            .map((item) => item.contentId)
            .sort(),
        }),
      )
      .digest("hex");
    const dryRun = options.dryRun !== false;
    const result: MemexV1MissingAnnotationParentRepairResult = {
      runId,
      dryRun,
      targetAnnotations: failedAnnotations.length,
      uniqueParentContentItems: parentItems.length,
      parentContentAlreadyAvailable:
        parentItems.length - parentItemsToImport.length,
      parentContentToImport: parentItemsToImport.length,
      parentContentImported: 0,
      parentContentFailed: 0,
      parentContentPending: 0,
      annotationsRetried: 0,
      annotationsSucceeded: 0,
      annotationsFailed: 0,
      annotationsPending: 0,
      annotationsBlockedByParent: 0,
      contentTypes,
      planHash,
    };
    if (dryRun) return result;
    if (options.expectedPlanHash !== planHash) {
      return yield* Effect.fail(
        new Error("Repair plan changed; run a new dry-run before executing"),
      );
    }

    if (parentItemsToImport.length > 0) {
      const parentContentIdsToImport = new Set(
        parentItemsToImport.map((item) => item.contentId),
      );
      const parentProjection: MemexV1Projection = {
        ...projection,
        content: parentItemsToImport,
        tags: [],
        contentTagRelationships: [],
        annotations: [],
        annotationTagRelationships: [],
      };
      yield* persistContent(context, {
        run,
        projection: parentProjection,
        options: {
          continueOnError: true,
          concurrency: MIGRATION_SAVE_CONCURRENCY,
          persistProgress: true,
          forceItemIds: parentContentIdsToImport,
        },
      }).pipe(ignorePendingContent());
      yield* loadRequests(context, run.id);
      const createdParentIds = parentItemsToImport.flatMap((item) => {
        const request = context.progress.requests.get(item.contentId);
        const id =
          context.progress.completedContent.get(item.contentId) ??
          request?.content_entity_id;
        return id ? [id] : [];
      });
      const ownedCreatedParentIds = yield* loadUserOwnedContentIds(context, {
        userId: run.destination_user_id,
        contentIds: createdParentIds,
      });
      for (const item of parentItemsToImport) {
        const request = context.progress.requests.get(item.contentId);
        const id =
          context.progress.completedContent.get(item.contentId) ??
          request?.content_entity_id;
        if (id && ownedCreatedParentIds.has(id)) {
          resolvedParentIds.set(item.contentId, id);
          context.progress.completedContent.set(item.contentId, id);
        }
      }
    }

    const readyAnnotations = failedAnnotations.filter((annotation) =>
      resolvedParentIds.has(annotation.parentContentId),
    );
    result.parentContentImported = parentItemsToImport.filter((item) =>
      resolvedParentIds.has(item.contentId),
    ).length;
    result.parentContentPending = parentItemsToImport.filter((item) => {
      if (resolvedParentIds.has(item.contentId)) return false;
      const request = context.progress.requests.get(item.contentId);
      return request?.overall_status === "running";
    }).length;
    result.parentContentFailed =
      parentItemsToImport.length -
      result.parentContentImported -
      result.parentContentPending;
    result.annotationsBlockedByParent =
      failedAnnotations.length - readyAnnotations.length;
    if (readyAnnotations.length === 0) return result;

    const readyAnnotationIds = new Set(
      readyAnnotations.map((annotation) => annotation.id),
    );
    const annotationTagRelationships =
      projection.annotationTagRelationships.filter((relationship) =>
        readyAnnotationIds.has(relationship.annotationId),
      );
    const tagIds = new Set(
      annotationTagRelationships.map((relationship) => relationship.tagId),
    );
    const retryProjection: MemexV1Projection = {
      ...projection,
      content: [],
      contentTagRelationships: [],
      tags: projection.tags.filter((tag) => tagIds.has(tag.id)),
      annotations: readyAnnotations,
      annotationTagRelationships,
    };
    const resolvedTagIds = yield* persistTags(context, {
      run,
      projection: retryProjection,
    });
    const retryItemIds = new Set(readyAnnotationIds);
    const failures =
      (yield* persistAnnotations(context, {
        run,
        projection: retryProjection,
        resolvedTagIds,
        resolvedContentIds: resolvedParentIds,
        options: {
          continueOnError: true,
          persistProgress: true,
          retryItemIds,
        },
      }).pipe(ignorePendingContent())) ?? [];
    result.annotationsRetried = readyAnnotations.length;
    result.annotationsSucceeded = readyAnnotations.filter((annotation) =>
      context.progress.completedAnnotations.has(annotation.id),
    ).length;
    result.annotationsFailed = failures.length;
    result.annotationsPending = Math.max(
      0,
      readyAnnotations.length -
        result.annotationsSucceeded -
        result.annotationsFailed,
    );
    return result;
  });
}
