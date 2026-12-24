import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  LinkedInContentEntity,
  SocialPostMediaEntry,
} from "@app/common/features/page-interactions/types";
import { mapLinkedInMediaAssetIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type {
  SaveContentInput,
  SaveContentOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  FunctionHandlerDeps,
  LinkedInTranscribeMedia,
  LinkedInUploadRemoteImage,
} from "../../core/handlers/types";
import { reportAsyncEnrichmentIssue } from "../../core/utils/async-enrichment-error-reporting";
import { attempt, databaseStep } from "../../core/utils/attempt";
import { type EnrichmentPlan } from "../../core/utils/deferred-enrichment";
import {
  getLinkedInAuthorAvatarAssetPath,
  getLinkedInMediaAssetPath,
} from "../utils/image-assets";
import { getErrorMessage } from "../../core/utils/error-message";
import { buildLinkedInProfileSaveEntity } from "../../core/utils/linkedin-author-profile";
import {
  buildLinkedInContentOutput,
  stripStoragePath,
  toLinkedInMetadata,
} from "../utils/linkedin-post-enrichment-metadata";
import { enrichLinkedInVideoTranscripts } from "../utils/linkedin-video-transcripts";
import type { EnrichLinkedInContentInput } from "../types";

type LinkedInPostImageMediaEntry = Extract<
  SocialPostMediaEntry,
  { type: "image" }
>;

type LinkedInPostMediaEnrichmentIssue = {
  stage:
    | "download-linkedin-post-image"
    | "analyze-linkedin-post-image"
    | "download-linkedin-video-thumbnail"
    | "transcribe-linkedin-video";
  message: string;
};

type LinkedInMediaResult = {
  entry: SocialPostMediaEntry;
  updated: boolean;
  issues: LinkedInPostMediaEnrichmentIssue[];
};

type LinkedInMediaPosition = {
  request: EnrichmentRequest;
  entityId: string;
  mediaIndex: number;
};

type SaveContent = (input: SaveContentInput) => Promise<SaveContentOutput>;

type EnrichmentRequest = {
  userId: string | null;
  saveContent: SaveContent;
  uploadRemoteImage: LinkedInUploadRemoteImage;
  transcribeMedia: LinkedInTranscribeMedia;
};

type LinkedInPostEnrichmentLogicDeps = {
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "linkedIn" | "pageInteractions"
  >;
  services: Pick<FunctionHandlerDeps["services"], "backendSentry">;
  hasStoredImageAssetPath: (assetPath: string) => Promise<boolean>;
  uploadRemoteProfileImageAssetFromSources: (params: {
    sourceUrls: string[];
    assetPath: string;
  }) => Promise<unknown>;
  analyzeStoredImage: (
    path: string,
  ) => Effect.Effect<string | undefined, unknown>;
};

export class LinkedInPostEnrichmentLogic extends Logic<
  LinkedInPostEnrichmentLogicDeps,
  Record<string, never>
> {
  constructor(deps: LinkedInPostEnrichmentLogicDeps) {
    super({ deps, initialState: {} });
  }

  /** Reports a failure one time and gives the issue for the output. */
  private reportMediaIssue(params: {
    position: LinkedInMediaPosition;
    error: unknown;
    stage: LinkedInPostMediaEnrichmentIssue["stage"];
    failure: string;
    extras: Record<string, string | number | undefined>;
  }): Effect.Effect<LinkedInPostMediaEnrichmentIssue> {
    const { position, error, stage } = params;
    const { entityId, mediaIndex, request } = position;
    return Effect.promise(async () => {
      reportAsyncEnrichmentIssue({
        backendSentry: this.deps.services.backendSentry,
        error,
        contentType: "linkedin",
        stage,
        entityId,
        userId: request.userId,
        extras: { mediaIndex, ...params.extras },
      });
      return {
        stage,
        message: `${params.failure} for media ${mediaIndex}: ${await getErrorMessage(error)}`,
      };
    });
  }

  private resolveAssetId(params: {
    position: LinkedInMediaPosition;
    assetId: string | undefined;
    type: "image" | "video-thumbnail";
  }): Effect.Effect<string, unknown> {
    const assetId = params.assetId?.trim();
    if (assetId) return Effect.succeed(assetId);
    return attempt(() =>
      mapLinkedInMediaAssetIdDeterministic({
        contentEntityId: params.position.entityId,
        index: params.position.mediaIndex,
        type: params.type,
      }),
    );
  }

  private storeRemoteImage(
    { entityId, mediaIndex, request }: LinkedInMediaPosition,
    image: {
      sourceUrl: string;
      assetPath: string;
      optimizeStage: string;
      fetchFailureMessage: string;
    },
  ): Effect.Effect<boolean, unknown> {
    const { assetPath, ...upload } = image;
    return Effect.gen({ self: this }, function* () {
      if (yield* attempt(() => this.deps.hasStoredImageAssetPath(assetPath))) {
        return false;
      }
      yield* attempt(async () =>
        request.uploadRemoteImage({
          ...upload,
          storagePath: `images/${assetPath}`,
          contentType: "linkedin",
          entityId,
          userId: request.userId ?? undefined,
          extras: { mediaIndex },
        }),
      );
      return true;
    });
  }

  /** Stores a post video's thumbnail in our image storage, keyed by `thumbnail.asset_id`. */
  private storeLinkedInVideoThumbnail(
    position: LinkedInMediaPosition,
    entry: Extract<SocialPostMediaEntry, { type: "video" }>,
  ): Effect.Effect<LinkedInMediaResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { thumbnail } = entry;
      const thumbnailUrl = thumbnail?.original_url?.trim();
      if (!thumbnail || !thumbnailUrl) {
        return { entry, updated: false, issues: [] };
      }

      const assetId = yield* this.resolveAssetId({
        position,
        assetId: thumbnail.asset_id,
        type: "video-thumbnail",
      });
      const assetPath = getLinkedInMediaAssetPath(assetId);
      return yield* this.storeRemoteImage(position, {
        sourceUrl: thumbnailUrl,
        assetPath,
        optimizeStage: "optimize-linkedin-video-thumbnail",
        fetchFailureMessage: "LinkedIn video thumbnail fetch failed",
      }).pipe(
        Effect.map((uploaded): LinkedInMediaResult => ({
          entry: { ...entry, thumbnail: { ...thumbnail, asset_id: assetId } },
          updated: uploaded || thumbnail.asset_id !== assetId,
          issues: [],
        })),
        Effect.catch((error) =>
          this.reportMediaIssue({
            position,
            error,
            stage: "download-linkedin-video-thumbnail",
            failure: "LinkedIn video thumbnail download failed",
            extras: { originalUrl: thumbnailUrl, assetId, assetPath },
          }).pipe(
            Effect.map((issue) => ({ entry, updated: false, issues: [issue] })),
          ),
        ),
      );
    });
  }

  private storeLinkedInPostImage(
    position: LinkedInMediaPosition,
    entry: LinkedInPostImageMediaEntry,
    sourceUrl: string,
  ): Effect.Effect<LinkedInMediaResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const assetId = yield* this.resolveAssetId({
        position,
        assetId: entry.asset_id,
        type: "image",
      });
      const assetPath = getLinkedInMediaAssetPath(assetId);
      const { storage_path: _storagePath, ...entryWithoutStoragePath } = entry;
      const nextEntry: LinkedInPostImageMediaEntry = {
        ...entryWithoutStoragePath,
        asset_id: assetId,
      };

      return yield* this.storeRemoteImage(position, {
        sourceUrl,
        assetPath,
        optimizeStage: "optimize-linkedin-post-image",
        fetchFailureMessage: "LinkedIn post image fetch failed",
      }).pipe(
        Effect.matchEffect({
          onFailure: (error) =>
            this.reportMediaIssue({
              position,
              error,
              stage: "download-linkedin-post-image",
              failure: "LinkedIn post image download failed",
              extras: { originalUrl: sourceUrl, assetId, assetPath },
            }).pipe(
              Effect.map((issue) => ({
                entry: stripStoragePath(entry),
                updated: false,
                issues: [issue],
              })),
            ),
          onSuccess: (uploaded) =>
            this.describeLinkedInPostImage(position, {
              entry: nextEntry,
              storagePath: `images/${assetPath}`,
              assetId,
              updatedBeforeAnalysis:
                uploaded ||
                entry.asset_id !== assetId ||
                entry.storage_path != null,
            }),
        }),
      );
    });
  }

  private describeLinkedInPostImage(
    position: LinkedInMediaPosition,
    image: {
      entry: LinkedInPostImageMediaEntry;
      storagePath: string;
      assetId: string;
      updatedBeforeAnalysis: boolean;
    },
  ): Effect.Effect<LinkedInMediaResult> {
    const { assetId, entry, storagePath, updatedBeforeAnalysis } = image;
    if (entry.description?.trim()) {
      return Effect.succeed({
        entry,
        updated: updatedBeforeAnalysis,
        issues: [],
      });
    }
    return this.deps.analyzeStoredImage(storagePath).pipe(
      Effect.flatMap((description) =>
        description
          ? Effect.succeed({
              entry: { ...entry, description },
              updated: true,
              issues: [],
            })
          : Effect.fail(
              new Error("LinkedIn post image analysis returned no content"),
            ),
      ),
      Effect.catch((error) =>
        this.reportMediaIssue({
          position,
          error,
          stage: "analyze-linkedin-post-image",
          failure: "LinkedIn post image analysis failed",
          extras: { originalUrl: entry.original_url, assetId, storagePath },
        }).pipe(
          Effect.map((issue) => ({
            entry,
            updated: updatedBeforeAnalysis,
            issues: [issue],
          })),
        ),
      ),
    );
  }

  private enrichLinkedInPostMedia(params: {
    request: EnrichmentRequest;
    entityId: string;
    media: SocialPostMediaEntry[];
  }) {
    const { entityId, media, request } = params;
    return Effect.forEach(
      media,
      (entry, mediaIndex): Effect.Effect<LinkedInMediaResult, unknown> => {
        const position = { request, entityId, mediaIndex };
        if (entry.type === "video") {
          return this.storeLinkedInVideoThumbnail(position, entry);
        }
        if (entry.type !== "image" || !entry.original_url?.trim()) {
          return Effect.succeed({
            entry: stripStoragePath(entry),
            updated: false,
            issues: [],
          });
        }
        return this.storeLinkedInPostImage(position, entry, entry.original_url);
      },
      { concurrency: "unbounded" },
    ).pipe(
      Effect.map((results) => ({
        media: results.map((result) => result.entry),
        updated: results.some((result) => result.updated),
        issues: results.flatMap((result) => result.issues),
      })),
    );
  }

  private ensureLinkedInProfileSaved(
    request: EnrichmentRequest,
    metadata: Partial<LinkedInContentEntity>,
  ): Effect.Effect<boolean, unknown> {
    const profile = buildLinkedInProfileSaveEntity(metadata);
    if (!profile) return Effect.succeed(false);
    return attempt(async () =>
      request.saveContent({
        data: profile,
        skipUserLibrary: true,
        skipBilling: true,
      }),
    ).pipe(
      Effect.uninterruptible,
      Effect.map((saved) => saved.isNew),
    );
  }

  private enrichLinkedInAuthorAvatar(params: {
    userId: string | null;
    metadata: Partial<LinkedInContentEntity>;
    entityId: string;
  }): Effect.Effect<boolean> {
    const authorHandle = params.metadata.author_handle?.trim();
    const authorAvatarUrl = params.metadata.author_avatar_url?.trim();
    if (!authorHandle || !authorAvatarUrl) return Effect.succeed(false);

    const assetPath = getLinkedInAuthorAvatarAssetPath(authorHandle);
    return Effect.gen({ self: this }, function* () {
      if (yield* attempt(() => this.deps.hasStoredImageAssetPath(assetPath))) {
        return false;
      }
      yield* attempt(async () =>
        this.deps.uploadRemoteProfileImageAssetFromSources({
          sourceUrls: [authorAvatarUrl],
          assetPath,
        }),
      );
      return true;
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          reportAsyncEnrichmentIssue({
            backendSentry: this.deps.services.backendSentry,
            error,
            contentType: "linkedin",
            stage: "download-linkedin-author-avatar",
            entityId: params.entityId,
            userId: params.userId,
            extras: { authorHandle, authorAvatarUrl, assetPath },
          });
          return false;
        }),
      ),
    );
  }

  enrichLinkedInContent(
    payload: EnrichLinkedInContentInput,
    request: EnrichmentRequest,
  ): Effect.Effect<EnrichContentOutput | EnrichmentPlan, unknown> {
    return Effect.gen({ self: this }, function* () {
      const entityId = payload.entity_id?.trim();
      if (!entityId) {
        return {
          success: true,
          updated: false,
          message: "No-op: missing entity_id",
        };
      }

      const row = yield* attempt(async () =>
        this.deps.storage.linkedIn.getContentEntity(entityId),
      );
      if (!row || row.type !== "linkedin") {
        return {
          success: true,
          updated: false,
          message: "No-op: LinkedIn post entity not found",
        };
      }

      const metadata = toLinkedInMetadata(row.metadata);
      const postMedia = (
        Array.isArray(metadata.media) ? metadata.media : []
      ).filter(
        (entry): entry is SocialPostMediaEntry =>
          entry.type === "image" || entry.type === "video",
      );
      const images = yield* this.enrichLinkedInPostMedia({
        request,
        entityId: row.id,
        media: postMedia,
      });
      const enriched = payload.skipMediaTranscription
        ? { media: images.media, updated: false, issues: [] }
        : yield* enrichLinkedInVideoTranscripts({
            backendSentry: this.deps.services.backendSentry,
            request,
            entityId: row.id,
            media: images.media,
            processingRequestId: payload.processingRequestId,
          });

      const updated = images.updated || enriched.updated;
      const issues = [...images.issues, ...enriched.issues];
      const output = buildLinkedInContentOutput({
        rowId: row.id,
        metadata: {
          ...metadata,
          ...(postMedia.length > 0 ? { media: enriched.media } : {}),
        },
        updated,
        message: updated ? undefined : "No-op: linkedin post already enriched",
        recoverableError:
          issues.length > 0
            ? {
                stage: issues[0].stage,
                message: issues.map((issue) => issue.message).join("; "),
              }
            : undefined,
        includeEntity: payload.waitForEnrichment,
      });

      return {
        required: (updated
          ? databaseStep(async () =>
              this.deps.storage.pageInteractions.patchContentEntityMetadata({
                contentEntityId: row.id,
                patch: { media: enriched.media },
              }),
            )
          : Effect.void
        ).pipe(Effect.as(output)),
        background: () =>
          Effect.all(
            [
              // A failed profile save does not stop the avatar.
              Effect.exit(this.ensureLinkedInProfileSaved(request, metadata)),
              this.enrichLinkedInAuthorAvatar({
                userId: request.userId,
                metadata,
                entityId: row.id,
              }),
            ],
            { concurrency: "unbounded" },
          ).pipe(
            Effect.flatMap(([profileSave, avatarUpdated]) =>
              Effect.map(profileSave, (profileUpdated) => ({
                ...output,
                updated: updated || profileUpdated || avatarUpdated,
              })),
            ),
          ),
      };
    });
  }
}
