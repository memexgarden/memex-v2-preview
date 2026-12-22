import { createHash, randomUUID } from "node:crypto";
import { invokeDirectFunction } from "../../cloud-functions/utils/direct-invoke";
import { isRegisteredUnaryFunctionName } from "../../cloud-functions/utils/registry";
import { createAdminDatabaseClient } from "../../core/database/admin-database-client";
import type { BackendDatabaseClient } from "../../core/database/database";
import { runBoundaryEffect } from "../../core/handlers/handler-effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { BackendContext } from "../../core/handlers/wrapper-types";
import { createBackendServices } from "../../core/live/backend-services";
import { createObjectStorageService } from "../../core/live/object-storage";
import { createConfiguredBackendStorage as createBackendStorage } from "../../core/live/setup-storage";
import { createBackendWorkflows } from "../../core/live/workflows";
import { getEnv } from "../../core/utils/env";
import {
  BackendSentryService,
  type BackendSentryServiceInterface,
} from "../../error-handling/services/backend-sentry-service";
import { MemexV1MigrationProgressStorage } from "../storage/memex-v1-migration-progress-storage";
import {
  type AnnotationPersistenceFailure,
  persistAnnotations,
} from "./annotation-import";
import { persistContent, stageContentRequests } from "./content-import";
import {
  MEMEX_V1_FIREBASE_PROJECT_ID,
  type MemexV1Projection,
} from "./contracts";
import { createDatabaseWriteLimitedFetch } from "./database-write-limited-fetch";
import {
  type MemexV1FailedContentRetryOptions,
  type MemexV1FailedContentRetryResult,
  retryFailedContentItems,
} from "./failed-content-retry";
import {
  type MemexV1FocusedContentOptions,
  type MemexV1FocusedContentResult,
  runFocusedPendingContentItems,
} from "./focused-content-processing";
import { earliestContentItems } from "./memex-v1-migration-worker-helpers";
import { getMigrationErrorMessage } from "./migration-error-message";
import {
  createItemsStillProcessingError,
  isContentProcessingPending,
  MIGRATION_SAVE_CONCURRENCY,
} from "./migration-item-save";
import {
  deferForContentProcessing,
  MigrationLeaseLostError,
  renewLease,
  updateRun,
} from "./migration-lease";
import {
  contentManifestProgress,
  loadProgress,
  loadRequests,
  persistProgress,
} from "./migration-progress";
import type {
  MigrationRun,
  MigrationWorkerContext,
} from "./migration-worker-context";
import { projectMemexV1Snapshot } from "./projection";
import {
  type MemexV1SampleMigrationOptions,
  type MemexV1SampleMigrationResult,
  runRepresentativeContentSample,
} from "./representative-content-sample";
import {
  createFirebaseIdToken,
  createServiceAccountAccessToken,
  MemexV1FirestoreSource,
  parseMemexV1ServiceAccount,
} from "./source";
import {
  type MemexV1StoredPdfMigrationOptions,
  type MemexV1StoredPdfMigrationResult,
  migrateStoredPdfContent,
} from "./stored-pdf-migration";
import { persistContentTagRelationships, persistTags } from "./tag-import";
import { loadUserOwnedContentIds } from "./user-owned-content-ids";

export type MemexV1WorkerResult = {
  claimed: number;
  advanced: number;
  failed: number;
};

export type MemexV1AnnotationRepairResult = {
  projected: number;
  repaired: number;
  deletedEmpty: number;
  notYetImported: number;
  retries: number;
  dryRun: boolean;
  images: number;
  screenshotSelectors: number;
  missingParents: number;
};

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

function retryDelayMilliseconds(failureCount: number): number {
  return Math.min(15 * 60_000, 30_000 * 2 ** Math.max(0, failureCount - 1));
}

export class MemexV1MigrationWorkerService {
  private readonly context: MigrationWorkerContext;

  constructor(options: {
    db?: BackendDatabaseClient;
    pdfSourceStorageBucket: string;
    serviceAccountJson: string;
    v1FirebaseApiKey?: string;
    v1PdfStorageWorkerUrl?: string;
    backendSentry?: BackendSentryServiceInterface;
  }) {
    const databaseWriteLimitedFetch = createDatabaseWriteLimitedFetch();
    const db =
      options.db ??
      createAdminDatabaseClient({ fetch: databaseWriteLimitedFetch });
    const serviceAccount = parseMemexV1ServiceAccount(
      options.serviceAccountJson,
    );
    const source = new MemexV1FirestoreSource({
      projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
      getAccessToken: () => createServiceAccountAccessToken(serviceAccount),
      getFirebaseIdToken: (legacyFirebaseUid) =>
        createFirebaseIdToken({
          serviceAccount,
          apiKey: options.v1FirebaseApiKey ?? getEnv("V1_FIREBASE_API_KEY"),
          legacyFirebaseUid,
        }),
      pdfStorageWorkerUrl:
        options.v1PdfStorageWorkerUrl ?? getEnv("V1_PDF_STORAGE_WORKER_URL"),
    });
    const getServerTimestamp = () => Date.now();
    const services = createBackendServices({
      db,
      memexV1Source: source,
    });
    const storage = createBackendStorage({
      initDb: () => {
        throw new Error(
          "Direct database access is no longer supported. Use the database client instead.",
        );
      },
      db,
      objectStorage: createObjectStorageService(),
      getServerTimestamp,
    });
    const backendContext: BackendContext = {
      db,
      services,
      storage,
      getServerTimestamp,
      ...createBackendWorkflows({
        pdfSourceStorageBucket: options.pdfSourceStorageBucket,
        db,
        storage,
        services,
        getServerTimestamp,
      }),
    };
    const backendSentry =
      options.backendSentry ??
      new BackendSentryService({
        dsn: getEnv("SENTRY_DSN"),
        isEnabled: () =>
          Boolean(getEnv("SENTRY_DSN")) && process.env.NODE_ENV !== "test",
        getEnvironment: () => process.env.NODE_ENV || "production",
      });
    this.context = {
      db,
      source,
      progressStorage: new MemexV1MigrationProgressStorage(db),
      backendContext,
      backendSentry,
      createFunctionDeps: (userId) => this.createFunctionDeps(userId),
      progress: {
        completedContent: new Map(),
        completedAnnotations: new Set(),
        itemFailures: new Map(),
        requests: new Map(),
        pendingCheckpoints: new Map(),
      },
      lease: { active: null, error: null },
    };
  }

  private createFunctionDeps(userId: string): FunctionHandlerDeps {
    const request = new Request(
      "https://migration-worker.internal/save-content-entity",
    );
    const buildDeps = (resolvedUserId: string | null): FunctionHandlerDeps => {
      const deps: FunctionHandlerDeps = {
        ...this.context.backendContext,
        request,
        userId: resolvedUserId,
        isServiceRequest: true,
        getApiUrl: () => getEnv("MEMEX_API_URL"),
        backgroundTaskTracker: {
          track: ({ functionName, promise, contextLabel, payload }) => {
            void promise.catch((error: unknown) => {
              this.context.backendContext.services.logger.error(
                "[user-data-migration-worker] background task failed",
                { functionName, contextLabel, error },
              );
              this.context.backendSentry.captureException(error, {
                context: "memex-v1-migration.background-task",
                extras: {
                  functionName,
                  contextLabel,
                  destinationUserId: resolvedUserId,
                  ...payload,
                },
              });
            });
          },
        },
      };
      deps.invokeRegisteredFunction = async (name, input, invokeOptions) => {
        if (!isRegisteredUnaryFunctionName(name)) {
          throw new Error(`Function "${name}" is not registered`);
        }
        return invokeDirectFunction(
          name,
          input as never,
          buildDeps(invokeOptions?.userId ?? resolvedUserId),
        );
      };
      return deps;
    };

    return buildDeps(userId);
  }

  async retryFailedContentItems(
    runId: string,
    options?: MemexV1FailedContentRetryOptions,
  ): Promise<MemexV1FailedContentRetryResult> {
    return retryFailedContentItems(this.context, runId, options);
  }

  async migrateStoredPdfContent(
    runId: string,
    options?: MemexV1StoredPdfMigrationOptions,
  ): Promise<MemexV1StoredPdfMigrationResult> {
    return migrateStoredPdfContent(this.context, runId, options);
  }

  async runFocusedPendingContentItems(
    runId: string,
    limit = 300,
    options?: MemexV1FocusedContentOptions,
  ): Promise<MemexV1FocusedContentResult> {
    return runFocusedPendingContentItems(this.context, runId, limit, options);
  }

  async runRepresentativeContentSample(
    runId: string,
    options?: MemexV1SampleMigrationOptions,
  ): Promise<MemexV1SampleMigrationResult> {
    return runRepresentativeContentSample(this.context, runId, options);
  }

  async repairMissingAnnotationParents(
    runId: string,
    options: {
      dryRun?: boolean;
      expectedPlanHash?: string;
      parentContentIds?: string[];
    } = {},
  ): Promise<MemexV1MissingAnnotationParentRepairResult> {
    if (options.parentContentIds?.length === 0) {
      throw new Error("Parent content selection must not be empty");
    }
    const requestedParentIds = options.parentContentIds
      ? new Set(options.parentContentIds)
      : null;
    const { data, error } = await this.context.db
      .from("user_data_migration_runs")
      .select(
        "id, legacy_firebase_uid, destination_user_id, consecutive_failures, status, stage, lease_owner, lease_expires_at",
      )
      .eq("id", runId)
      .single();
    if (error) throw error;
    const run = data as MigrationRun;
    if (run.status !== "completed" || run.stage !== "completed") {
      throw new Error(
        "Missing-parent repair requires a completed migration run",
      );
    }
    if (
      run.lease_owner &&
      run.lease_expires_at &&
      Date.parse(run.lease_expires_at) > Date.now()
    ) {
      throw new Error("Pause the migration before repairing annotations");
    }

    const missingParentErrorPrefix =
      "Could not resolve migrated content for annotation ";
    await loadProgress(this.context, run.id);
    const failedAnnotationRequests = [
      ...this.context.progress.requests.entries(),
    ].filter(
      ([, request]) =>
        request.migration_item_kind === "annotation" &&
        request.migration_error?.startsWith(missingParentErrorPrefix),
    );
    const snapshot = await this.context.source.readSnapshot(
      run.legacy_firebase_uid,
    );
    const projection = await projectMemexV1Snapshot({
      snapshot,
      destinationUserId: run.destination_user_id,
    });
    const projectedAnnotations = new Map(
      projection.annotations.map((annotation) => [annotation.id, annotation]),
    );
    const verifiedFailedAnnotations = failedAnnotationRequests.map(
      ([itemId, request]) => {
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
      },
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
    const parentItems = [...targetParentIds].map((contentId) => {
      const item = contentById.get(contentId);
      if (!item) {
        throw new Error(
          `Could not find V1 root content ${contentId}; no repair was started`,
        );
      }
      return item;
    });
    const mappedParentIds = parentItems.flatMap((item) => {
      const id = this.context.progress.completedContent.get(item.contentId);
      return id ? [id] : [];
    });
    const ownedContentIds = await loadUserOwnedContentIds(this.context, {
      userId: run.destination_user_id,
      contentIds: [...targetParentIds, ...mappedParentIds],
    });
    const resolvedParentIds = new Map<string, string>();
    const parentItemsToImport: typeof parentItems = [];
    for (const item of parentItems) {
      const mappedId = this.context.progress.completedContent.get(
        item.contentId,
      );
      if (mappedId && ownedContentIds.has(mappedId)) {
        resolvedParentIds.set(item.contentId, mappedId);
      } else if (ownedContentIds.has(item.contentId)) {
        resolvedParentIds.set(item.contentId, item.contentId);
      } else {
        this.context.progress.completedContent.delete(item.contentId);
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
      throw new Error(
        "Repair plan changed; run a new dry-run before executing",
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
      try {
        await runBoundaryEffect(
          persistContent(this.context, {
            run,
            projection: parentProjection,
            workerId: null,
            options: {
              continueOnError: true,
              concurrency: MIGRATION_SAVE_CONCURRENCY,
              persistProgress: true,
              forceItemIds: parentContentIdsToImport,
            },
          }),
        );
      } catch (error) {
        if (!isContentProcessingPending(error)) throw error;
      }
      await runBoundaryEffect(loadRequests(this.context, run.id));
      const createdParentIds = parentItemsToImport.flatMap((item) => {
        const request = this.context.progress.requests.get(item.contentId);
        const id =
          this.context.progress.completedContent.get(item.contentId) ??
          request?.content_entity_id;
        return id ? [id] : [];
      });
      const ownedCreatedParentIds = await loadUserOwnedContentIds(
        this.context,
        {
          userId: run.destination_user_id,
          contentIds: createdParentIds,
        },
      );
      for (const item of parentItemsToImport) {
        const request = this.context.progress.requests.get(item.contentId);
        const id =
          this.context.progress.completedContent.get(item.contentId) ??
          request?.content_entity_id;
        if (id && ownedCreatedParentIds.has(id)) {
          resolvedParentIds.set(item.contentId, id);
          this.context.progress.completedContent.set(item.contentId, id);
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
      const request = this.context.progress.requests.get(item.contentId);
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
    const resolvedTagIds = await persistTags(this.context, {
      run,
      projection: retryProjection,
      workerId: null,
    });
    const retryItemIds = new Set(readyAnnotationIds);
    let failures: AnnotationPersistenceFailure[] = [];
    try {
      failures = await persistAnnotations(this.context, {
        run,
        projection: retryProjection,
        resolvedTagIds,
        resolvedContentIds: resolvedParentIds,
        workerId: null,
        options: {
          continueOnError: true,
          persistProgress: true,
          retryItemIds,
        },
      });
    } catch (error) {
      if (!isContentProcessingPending(error)) throw error;
    }
    result.annotationsRetried = readyAnnotations.length;
    result.annotationsSucceeded = readyAnnotations.filter((annotation) =>
      this.context.progress.completedAnnotations.has(annotation.id),
    ).length;
    result.annotationsFailed = failures.length;
    result.annotationsPending = Math.max(
      0,
      readyAnnotations.length -
        result.annotationsSucceeded -
        result.annotationsFailed,
    );
    return result;
  }

  async repairImportedAnnotations(
    runId: string,
    options: { dryRun?: boolean; imagesOnly?: boolean } = {},
  ): Promise<MemexV1AnnotationRepairResult> {
    const { data, error } = await this.context.db
      .from("user_data_migration_runs")
      .select(
        "id, legacy_firebase_uid, destination_user_id, consecutive_failures, lease_owner, lease_expires_at",
      )
      .eq("id", runId)
      .single();
    if (error) throw error;
    const run = data as MigrationRun;
    if (
      run.lease_owner &&
      run.lease_expires_at &&
      Date.parse(run.lease_expires_at) > Date.now()
    ) {
      throw new Error("Pause the migration before repairing annotations");
    }
    await loadProgress(this.context, run.id);
    const snapshot = await this.context.source.readSnapshot(
      run.legacy_firebase_uid,
    );
    const projection = await projectMemexV1Snapshot({
      snapshot,
      destinationUserId: run.destination_user_id,
    });
    const existingAnnotationIds = await loadUserOwnedContentIds(this.context, {
      userId: run.destination_user_id,
      contentIds: [
        ...projection.annotations.map((annotation) => annotation.id),
        ...projection.skippedAnnotationIds.map(
          (annotation) => annotation.annotationId,
        ),
      ],
    });
    const annotations = projection.annotations.filter((annotation) =>
      options.imagesOnly
        ? Boolean(annotation.images?.length)
        : existingAnnotationIds.has(annotation.id) ||
          Boolean(annotation.images?.length),
    );
    const repairedAnnotationIds = new Set(
      annotations.map((annotation) => annotation.id),
    );
    const annotationTagRelationships =
      projection.annotationTagRelationships.filter((relationship) =>
        repairedAnnotationIds.has(relationship.annotationId),
      );
    const repairTagIds = new Set(
      annotationTagRelationships.map((relationship) => relationship.tagId),
    );
    const repairProjection: MemexV1Projection = {
      ...projection,
      annotations,
      tags: projection.tags.filter((tag) => repairTagIds.has(tag.id)),
      annotationTagRelationships,
    };
    const existingParentIds = await loadUserOwnedContentIds(this.context, {
      userId: run.destination_user_id,
      contentIds: [
        ...new Set(annotations.map((annotation) => annotation.parentContentId)),
      ],
    });
    const resolvedContentIds = new Map(
      [...existingParentIds].map((contentId) => [contentId, contentId]),
    );
    const ownedMappedParentIds = await loadUserOwnedContentIds(this.context, {
      userId: run.destination_user_id,
      contentIds: [
        ...new Set(
          annotations.flatMap((annotation) => {
            const id = this.context.progress.completedContent.get(
              annotation.parentContentId,
            );
            return id ? [id] : [];
          }),
        ),
      ],
    });
    for (const annotation of annotations) {
      const resolvedId = this.context.progress.completedContent.get(
        annotation.parentContentId,
      );
      if (resolvedId && ownedMappedParentIds.has(resolvedId))
        resolvedContentIds.set(annotation.parentContentId, resolvedId);
    }
    const annotationsWithParents = annotations.filter((annotation) =>
      resolvedContentIds.has(annotation.parentContentId),
    );
    const missingParents = annotations.filter(
      (annotation) => !resolvedContentIds.has(annotation.parentContentId),
    ).length;
    const eligibleAnnotationIds = new Set(
      annotationsWithParents.map((annotation) => annotation.id),
    );
    const eligibleAnnotationTagRelationships =
      repairProjection.annotationTagRelationships.filter((relationship) =>
        eligibleAnnotationIds.has(relationship.annotationId),
      );
    const eligibleTagIds = new Set(
      eligibleAnnotationTagRelationships.map(
        (relationship) => relationship.tagId,
      ),
    );
    const eligibleRepairProjection: MemexV1Projection = {
      ...repairProjection,
      annotations: annotationsWithParents,
      tags: repairProjection.tags.filter((tag) => eligibleTagIds.has(tag.id)),
      annotationTagRelationships: eligibleAnnotationTagRelationships,
    };
    const images = new Set(
      annotationsWithParents.flatMap((annotation) =>
        (annotation.images ?? []).map((image) => image.id),
      ),
    ).size;
    const screenshotSelectors = new Set(
      annotationsWithParents.flatMap((annotation) =>
        (annotation.images ?? []).flatMap((image) =>
          image.selectorId ? [image.selectorId] : [],
        ),
      ),
    ).size;
    if (options.dryRun)
      return {
        projected: annotations.length,
        repaired: 0,
        deletedEmpty: 0,
        notYetImported: annotations.filter(
          (annotation) => !existingAnnotationIds.has(annotation.id),
        ).length,
        retries: 0,
        dryRun: true,
        images,
        screenshotSelectors,
        missingParents,
      };
    const resolvedTagIds = await persistTags(this.context, {
      run,
      projection: eligibleRepairProjection,
      workerId: null,
    });
    let pendingProjection = eligibleRepairProjection;
    let failures: AnnotationPersistenceFailure[] = [];
    let retries = 0;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      failures = await persistAnnotations(this.context, {
        run,
        projection: pendingProjection,
        resolvedTagIds,
        resolvedContentIds,
        workerId: null,
        options: { continueOnError: true, persistProgress: true },
      });
      if (failures.length === 0) break;
      retries += 1;
      const failedIds = new Set(
        failures.map((failure) => failure.annotationId),
      );
      pendingProjection = {
        ...eligibleRepairProjection,
        annotations: eligibleRepairProjection.annotations.filter((annotation) =>
          failedIds.has(annotation.id),
        ),
        annotationTagRelationships:
          eligibleRepairProjection.annotationTagRelationships.filter(
            (relationship) => failedIds.has(relationship.annotationId),
          ),
      };
    }
    if (failures.length > 0) {
      throw new Error(
        `Failed to repair ${failures.length} annotations after retries: ${failures
          .slice(0, 5)
          .map((failure) => `${failure.annotationId}: ${failure.message}`)
          .join("; ")}`,
      );
    }

    let deletedEmpty = 0;
    const deletedEmptyContentIds: string[] = [];
    for (const skipped of options.imagesOnly
      ? []
      : projection.skippedAnnotationIds) {
      if (!existingAnnotationIds.has(skipped.annotationId)) continue;
      await this.context.backendContext.storage.pageInteractions.deleteAnnotationByContentId(
        skipped.annotationId,
        { user_id: run.destination_user_id },
      );
      deletedEmptyContentIds.push(skipped.annotationId);
      if (skipped.selectorId) {
        await this.context.backendContext.storage.pageInteractions.deleteSelectorByContentId(
          skipped.selectorId,
          { user_id: run.destination_user_id },
        );
        deletedEmptyContentIds.push(skipped.selectorId);
      }
      deletedEmpty += 1;
    }
    if (deletedEmptyContentIds.length > 0) {
      const syncDeps = this.context.createFunctionDeps(run.destination_user_id);
      const uniqueDeletedContentIds = [...new Set(deletedEmptyContentIds)];
      try {
        for (const contentId of uniqueDeletedContentIds) {
          await syncDeps.searchWorkflow.deleteSearchContentPoints({
            deps: syncDeps,
            contentId,
          });
        }
      } catch (syncError) {
        this.context.backendSentry.captureException(syncError, {
          context:
            "memex-v1-migration:repair-delete-empty-annotations:qdrant-sync",
          extras: {
            runId: run.id,
            userId: run.destination_user_id,
            contentCount: uniqueDeletedContentIds.length,
          },
        });
        throw syncError;
      }
    }

    return {
      projected: annotations.length,
      repaired: annotationsWithParents.length,
      deletedEmpty,
      notYetImported: 0,
      retries,
      dryRun: false,
      images,
      screenshotSelectors,
      missingParents,
    };
  }

  private async runMigration(
    run: MigrationRun,
    workerId: string,
  ): Promise<void> {
    if (run.stage === "v1_content_processing") {
      // The queue owns item processing at this stage. Avoid loading every
      // request payload just to decide whether the queue is still pending.
      const summary = await this.context.progressStorage.getSummary(run.id);
      if (summary.some((row) => Number(row.pending) > 0)) {
        await deferForContentProcessing(this.context, run.id);
        return;
      }
    }

    await loadProgress(this.context, run.id);
    const contentStagingWasInterrupted = run.stage === "v1_content_staging";
    const contentProgress = contentManifestProgress(this.context);
    if (contentStagingWasInterrupted || contentProgress.total === 0) {
      await updateRun(this.context, run.id, {
        status: "running",
        stage: "v1_source_read",
        started_at: run.started_at ?? new Date().toISOString(),
        failure_code: null,
      });
      const snapshot = await this.context.source.readSnapshot(
        run.legacy_firebase_uid,
      );
      await renewLease(this.context, run.id, workerId);
      await updateRun(this.context, run.id, { stage: "v1_projecting" });
      const projection = await projectMemexV1Snapshot({
        snapshot,
        destinationUserId: run.destination_user_id,
      });
      if (projection.content.length === 0) {
        throw new Error("V1 source contains no resolvable saved content");
      }
      await updateRun(this.context, run.id, { stage: "v1_content_staging" });
      await runBoundaryEffect(
        stageContentRequests(this.context, {
          run,
          items: earliestContentItems(projection.content),
          workerId,
          queued: true,
        }),
      );
      await deferForContentProcessing(this.context, run.id);
      return;
    }

    if (contentProgress.pending > 0) {
      await deferForContentProcessing(this.context, run.id);
      return;
    }

    await updateRun(this.context, run.id, {
      stage: "v1_relationship_source_read",
    });
    const snapshot = await this.context.source.readSnapshot(
      run.legacy_firebase_uid,
    );
    await renewLease(this.context, run.id, workerId);
    const projection = await projectMemexV1Snapshot({
      snapshot,
      destinationUserId: run.destination_user_id,
    });
    const resolvedContentIds = this.context.progress.completedContent;
    await updateRun(this.context, run.id, { stage: "v1_tags" });
    const tagIds = await persistTags(this.context, {
      run,
      projection,
      workerId,
    });
    await updateRun(this.context, run.id, { stage: "v1_annotations" });
    await persistAnnotations(this.context, {
      run,
      projection,
      resolvedTagIds: tagIds,
      resolvedContentIds,
      workerId,
    });
    await updateRun(this.context, run.id, { stage: "v1_content_tags" });
    await persistContentTagRelationships(this.context, {
      run,
      projection,
      resolvedTagIds: tagIds,
      resolvedContentIds,
      workerId,
    });
    await loadProgress(this.context, run.id);
    const summary = await this.context.progressStorage.getSummary(run.id);
    if (summary.some((row) => row.pending > 0)) {
      throw createItemsStillProcessingError(run.id);
    }
    if (this.context.progress.itemFailures.size > 0) {
      await persistProgress(this.context, run.id);
    }
    const failedItemsByKind = Object.fromEntries(
      summary
        .filter((row) => row.failed > 0)
        .map((row) => [row.item_kind, Number(row.failed)]),
    );
    const failedItemCount = Object.values(failedItemsByKind).reduce(
      (total, count) => total + count,
      0,
    );
    await updateRun(this.context, run.id, {
      status: "completed",
      stage: "completed",
      completed_at: new Date().toISOString(),
      failed_at: null,
      consecutive_failures: 0,
      lease_owner: null,
      lease_expires_at: null,
      failure_code: null,
      failure_metadata: {
        source_project_id: MEMEX_V1_FIREBASE_PROJECT_ID,
        source_read_counts: projection.sourceReadCounts,
        projected_counts: {
          content: projection.content.length,
          tags: projection.tags.length,
          annotations: projection.annotations.length,
        },
        item_failures: {
          total: failedItemCount,
          by_kind: failedItemsByKind,
        },
        skipped: projection.skipped,
      },
    });
  }

  async runBatch(batchSize = 1): Promise<MemexV1WorkerResult> {
    const workerId = randomUUID();
    const { data, error } = await this.context.db.rpc(
      "claim_user_data_migration_runs",
      {
        p_lease_owner: workerId,
        p_limit: Math.max(1, Math.min(batchSize, 5)),
        p_lease_seconds: 600,
      },
    );
    if (error) throw error;
    const runs = (data ?? []) as MigrationRun[];
    let advanced = 0;
    let failed = 0;
    for (const run of runs) {
      this.context.lease.active = { runId: run.id, workerId };
      this.context.lease.error = null;
      let heartbeat = Promise.resolve();
      const heartbeatTimer = setInterval(() => {
        heartbeat = heartbeat
          .then(async () => {
            await renewLease(this.context, run.id, workerId);
            await persistProgress(this.context, run.id);
          })
          .catch((error: unknown) => {
            this.context.lease.error = error;
            if (!(error instanceof MigrationLeaseLostError)) {
              this.context.backendSentry.captureException(
                error instanceof Error
                  ? error
                  : new Error(getMigrationErrorMessage(error)),
                {
                  context: "memex-v1-migration.heartbeat",
                  extras: { runId: run.id },
                },
              );
            }
          });
      }, 30_000);
      try {
        await this.runMigration(run, workerId);
        advanced += 1;
      } catch (error) {
        if (
          error instanceof MigrationLeaseLostError ||
          this.context.lease.error
        ) {
          this.context.backendContext.services.logger.warn(
            "[user-data-migration-worker] stopped run because its lease was lost or paused",
            { runId: run.id },
          );
          continue;
        }
        if (isContentProcessingPending(error)) {
          await updateRun(this.context, run.id, {
            stage: "retry_wait",
            next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
            lease_owner: null,
            lease_expires_at: null,
          });
          continue;
        }
        failed += 1;
        const normalizedError =
          error instanceof Error
            ? error
            : new Error(getMigrationErrorMessage(error));
        this.context.backendSentry.captureException(normalizedError, {
          context: "memex-v1-migration.worker-run",
          extras: {
            runId: run.id,
            destinationUserId: run.destination_user_id,
            legacyFirebaseUid: run.legacy_firebase_uid,
          },
        });
        const failureCount = run.consecutive_failures + 1;
        const terminal = failureCount >= 10;
        await updateRun(this.context, run.id, {
          status: terminal ? "failed" : "running",
          stage: terminal ? "failed" : "retry_wait",
          consecutive_failures: failureCount,
          next_attempt_at: new Date(
            Date.now() + retryDelayMilliseconds(failureCount),
          ).toISOString(),
          lease_owner: null,
          lease_expires_at: null,
          failed_at: terminal ? new Date().toISOString() : null,
          failure_code: terminal ? "V1_MIGRATION_FAILED" : "V1_MIGRATION_RETRY",
          failure_metadata: {
            support_message: normalizedError.message.slice(0, 500),
          },
        });
      } finally {
        clearInterval(heartbeatTimer);
        await heartbeat;
        this.context.lease.active = null;
        this.context.lease.error = null;
      }
    }
    return { claimed: runs.length, advanced, failed };
  }
}
