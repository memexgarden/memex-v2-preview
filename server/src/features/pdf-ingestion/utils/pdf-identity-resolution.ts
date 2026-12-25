import { Effect } from "effect";
import { attempt, attemptSync, attemptWrite } from "../../core/utils/attempt";
import type { PdfIngestionJobRow, PdfMetadata } from "../types";
import {
  findPdfContentEntityByFingerprint,
  loadContentEntityMetadata,
  patchContentEntityMetadata,
} from "./pdf-content-entity-operations";
import { throwIfDatabaseError } from "./pdf-ingestion-errors";
import type { PdfIngestionOperationContext } from "./pdf-ingestion-logic-types";
import { mergeSourceUrls } from "./pdf-initialize-mapping";
import { getPdfIngestionJobOptions } from "./pdf-job-options";
import { pdfMetadataObject } from "./pdf-metadata-normalization";
import {
  mapUserLibraryIdDeterministicForWorker,
  mapPdfContentIdDeterministicForWorker,
} from "./pdf-source-identity";
import { canonicalizePdfSourceObjectBestEffort } from "./pdf-source-objects";
import { getCanonicalPdfSourceStoragePath } from "./pdf-storage-locations";

type PdfIdentityResolutionDeps = Pick<
  PdfIngestionOperationContext,
  "storage" | "logger" | "sourceStorageBucket" | "saveContentEntityDeps"
>;

export function linkUserToFinalPdfEntity(
  deps: PdfIdentityResolutionDeps,
  {
    userId,
    finalContentEntityId,
  }: {
    userId: string;
    finalContentEntityId: string;
  },
): Effect.Effect<void, unknown> {
  const { saveContentEntityDeps } = deps;
  const userLibraryId = mapUserLibraryIdDeterministicForWorker({
    userId,
    contentId: finalContentEntityId,
  });
  return attempt(() =>
    deps.storage.linkUserContent({
      id: userLibraryId,
      user_id: userId,
      content_id: finalContentEntityId,
    }),
  ).pipe(
    Effect.andThen(
      saveContentEntityDeps.searchWorkflow
        .syncSearchContentUserIds({
          deps: saveContentEntityDeps,
          contentId: finalContentEntityId,
        })
        .pipe(
          Effect.tapError((error) =>
            Effect.sync(() =>
              saveContentEntityDeps.services.backendSentry.captureException(
                error,
                {
                  context: "pdf-ingestion:link-user-to-final-pdf:qdrant-sync",
                  extras: {
                    userId,
                    contentId: finalContentEntityId,
                  },
                },
              ),
            ),
          ),
        ),
    ),
    Effect.uninterruptible,
  );
}

type PdfIdentity = {
  contentEntityId: string;
  sourceStoragePath: string;
  identityStatus: string;
};

export function resolvePdfContentIdentity(
  deps: PdfIdentityResolutionDeps,
  {
    jobRow,
    sourceFingerprint,
    pdfMetadataPatch,
    sourceBytes,
  }: {
    jobRow: PdfIngestionJobRow;
    sourceFingerprint: string;
    pdfMetadataPatch: PdfMetadata;
    sourceBytes: Uint8Array;
  },
): Effect.Effect<PdfIdentity, unknown> {
  return Effect.gen(function* () {
    const storage = deps.storage;
    const { saveContentEntityDeps } = deps;
    const provisionalContentEntityId = jobRow.content_entity_id;
    const finalContentEntityId = mapPdfContentIdDeterministicForWorker({
      fingerprint: sourceFingerprint,
    });
    const canonicalSourceStoragePath = getCanonicalPdfSourceStoragePath({
      contentEntityId: finalContentEntityId,
    });
    const sourceStoragePath = yield* attemptWrite(() =>
      canonicalizePdfSourceObjectBestEffort(deps, {
        userId: jobRow.user_id,
        fromPath: jobRow.source_storage_path,
        toPath: canonicalSourceStoragePath,
        bytes: sourceBytes,
        jobId: jobRow.id,
      }),
    );

    const finalExisting = yield* attempt(() =>
      findPdfContentEntityByFingerprint(deps, {
        finalContentEntityId,
        fingerprint: sourceFingerprint,
      }),
    );
    const identityOptions = {
      ...getPdfIngestionJobOptions(jobRow),
      provisional_content_entity_id: provisionalContentEntityId,
      final_content_entity_id: finalContentEntityId,
      canonical_source_storage_path: sourceStoragePath,
    };

    if (!finalExisting || finalExisting.id === provisionalContentEntityId) {
      yield* patchContentEntityMetadata(deps, {
        contentEntityId: provisionalContentEntityId,
        metadataPatch: {
          ...(pdfMetadataPatch ?? {}),
          canonical_fingerprint: sourceFingerprint,
          pdf_source_fingerprint: sourceFingerprint,
        },
      });
      const { error: updateEntityError } = yield* attemptWrite(() =>
        storage.updateContentEntity(
          provisionalContentEntityId,
          { id: finalContentEntityId, external_id: sourceFingerprint },
          "Failed to rekey provisional PDF entity",
        ),
      );
      yield* attemptSync(() =>
        throwIfDatabaseError(
          updateEntityError,
          "Failed to rekey provisional PDF entity",
        ),
      );

      yield* storage.updateIngestionJob(
        jobRow.id,
        {
          content_entity_id: finalContentEntityId,
          source_storage_path: sourceStoragePath,
          options: {
            ...identityOptions,
            identity_status: "resolved",
          },
        },
        "Failed to patch PDF job identity resolution",
      );

      return {
        contentEntityId: finalContentEntityId,
        sourceStoragePath,
        identityStatus: "resolved",
      };
    }

    const provisionalMetadata = yield* attempt(() =>
      loadContentEntityMetadata(deps, {
        contentEntityId: provisionalContentEntityId,
      }),
    );
    const finalMetadata = pdfMetadataObject(finalExisting.metadata);
    const missingMetadata = Object.fromEntries(
      Object.entries(provisionalMetadata).filter(
        ([key]) => finalMetadata[key] === undefined,
      ),
    );
    yield* patchContentEntityMetadata(deps, {
      contentEntityId: finalExisting.id,
      metadataPatch: {
        ...missingMetadata,
        ...(pdfMetadataPatch ?? {}),
        canonical_fingerprint: sourceFingerprint,
        pdf_source_fingerprint: sourceFingerprint,
        source_urls: mergeSourceUrls(
          provisionalMetadata.source_urls,
          finalMetadata.source_urls,
        ),
      },
    });
    const { user_id: userId } = jobRow;
    if (userId) {
      yield* linkUserToFinalPdfEntity(deps, {
        userId,
        finalContentEntityId: finalExisting.id,
      });
    }

    yield* storage.updateIngestionJob(
      jobRow.id,
      {
        content_entity_id: finalExisting.id,
        source_storage_path: sourceStoragePath,
        status: "cancelled",
        finished_at: new Date().toISOString(),
        options: {
          ...identityOptions,
          final_content_entity_id: finalExisting.id,
          identity_status: "superseded",
        },
      },
      "Failed to supersede duplicate PDF job",
    );

    yield* attemptWrite(() =>
      storage.deleteContentEntity(provisionalContentEntityId),
    );
    yield* saveContentEntityDeps.searchWorkflow
      .deleteSearchContentPoints({
        deps: saveContentEntityDeps,
        contentId: provisionalContentEntityId,
      })
      .pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            saveContentEntityDeps.services.backendSentry.captureException(
              error,
              {
                context: "pdf-ingestion:delete-provisional-pdf:qdrant-sync",
                extras: {
                  jobId: jobRow.id,
                  contentId: provisionalContentEntityId,
                },
              },
            ),
          ),
        ),
        Effect.uninterruptible,
      );

    return {
      contentEntityId: finalExisting.id,
      sourceStoragePath,
      identityStatus: "superseded",
    };
  });
}
