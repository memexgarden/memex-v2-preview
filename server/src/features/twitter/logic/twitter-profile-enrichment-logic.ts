import type {
  TwitterProfileContentEntity,
  AvatarMediaEntry,
  BannerMediaEntry,
  TwitterProfileMediaEntry,
} from "@app/common/features/page-interactions/types";
import { Effect } from "effect";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "../../core/handlers/types";
import type { ContentEntityPersistence } from "../../page-interactions/types";
import { attempt, attemptSync, databaseStep } from "../../core/utils/attempt";
import type { EnrichmentPlan } from "../../core/utils/deferred-enrichment";
import {
  getTwitterProfileAvatarAssetPath,
  getTwitterProfileBannerAssetPath,
} from "../utils/image-assets";
import type { TwitterContentEnrichmentCollaborators } from "../utils/content-enrichment";
import type { TwitterWorkflow } from "../types";

type TwitterProfileEnrichmentLogicProps = BackendLogicProps<
  "twitter",
  "openRouter" | "backendSentry" | "logger"
> &
  Pick<TwitterContentEnrichmentCollaborators, "reportAsyncEnrichmentIssue"> &
  Pick<TwitterWorkflow, "uploadTwitterProfileImageAsset"> & {
    pageInteractions: Pick<
      ContentEntityPersistence,
      "patchContentEntityMetadata"
    >;
    analyzeRemoteImageForIndexing(
      sourceUrl: string,
    ): Effect.Effect<string | undefined, unknown>;
    hasStoredImageAssetPath(params: {
      assetPath: string;
    }): Effect.Effect<boolean, unknown>;
    buildUnavatarUrl(handle: string): string;
    uploadRemoteAvatar(params: {
      sourceUrls: Array<string | undefined>;
      assetPath: string;
    }): Effect.Effect<unknown, unknown>;
  };

export type EnrichTwitterProfileContentInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
};

type ProfileMediaParams = {
  userId: string | null;
  authorHandle: string;
  entityId: string;
  media: TwitterProfileMediaEntry[];
};

function toTwitterProfileMetadata(
  metadata: unknown,
): Partial<TwitterProfileContentEntity> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Partial<TwitterProfileContentEntity>;
}

function buildTwitterProfileOutput(params: {
  rowId: string;
  metadata: Partial<TwitterProfileContentEntity>;
  updated: boolean;
  message?: string;
  includeEntity?: boolean;
}): EnrichContentOutput {
  return {
    success: true,
    updated: params.updated,
    message: params.message,
    ...(params.includeEntity
      ? {
          entity: {
            ...params.metadata,
            id: params.rowId,
            type: "twitterProfile",
          } as TwitterProfileContentEntity,
        }
      : {}),
  };
}

export class TwitterProfileEnrichmentLogic extends Logic<
  TwitterProfileEnrichmentLogicProps,
  Record<string, never>
> {
  constructor(deps: TwitterProfileEnrichmentLogicProps) {
    super({ deps, initialState: {} });
  }

  enrich(
    payload: EnrichTwitterProfileContentInput,
    userId: string | null,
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

      const row = yield* attempt(() =>
        this.deps.storage.twitter.getTwitterProfileContentEntity(entityId),
      );

      if (!row || row.type !== "twitterProfile") {
        return {
          success: true,
          updated: false,
          message: "No-op: Twitter profile entity not found",
        };
      }

      const metadata = toTwitterProfileMetadata(row.metadata);
      const authorHandle = metadata.author_handle?.trim();
      const profileMedia = (
        Array.isArray(metadata.media) ? metadata.media : []
      ).filter(
        (entry): entry is AvatarMediaEntry | BannerMediaEntry =>
          entry.type === "avatar" || entry.type === "banner",
      );

      if (!authorHandle || profileMedia.length === 0) {
        return {
          success: true,
          updated: false,
          message: "No-op: twitter profile already enriched",
        };
      }

      const profile = { userId, authorHandle, entityId: row.id };
      const analysis = yield* this.analyzeTwitterProfileMedia({
        ...profile,
        media: profileMedia,
      });
      const { media } = analysis;

      const buildOutput = (updated: boolean, includeEntity?: boolean) =>
        buildTwitterProfileOutput({
          rowId: row.id,
          metadata: { ...metadata, media },
          updated,
          message: updated
            ? undefined
            : "No-op: twitter profile already enriched",
          includeEntity,
        });
      const storeImages = this.persistTwitterProfileMedia({
        ...profile,
        media,
      });
      const storeDescriptions = databaseStep(() =>
        this.deps.pageInteractions.patchContentEntityMetadata({
          contentEntityId: row.id,
          patch: { media },
        }),
      ).pipe(
        // The images are stored also when the descriptions are lost.
        Effect.tapError(() => Effect.exit(storeImages)),
      );
      return {
        required: (analysis.updated ? storeDescriptions : Effect.void).pipe(
          Effect.as(buildOutput(analysis.updated, payload.waitForEnrichment)),
        ),
        background: () =>
          Effect.map(storeImages, (uploaded) =>
            buildOutput(analysis.updated || uploaded),
          ),
      };
    });
  }

  private analyzeTwitterProfileMedia(
    params: ProfileMediaParams,
  ): Effect.Effect<{ media: TwitterProfileMediaEntry[]; updated: boolean }> {
    if (!this.deps.services.openRouter) {
      return Effect.succeed({ media: params.media, updated: false });
    }

    return Effect.forEach(
      params.media,
      (entry) => {
        if (entry.description?.trim().length || !entry.original_url?.trim()) {
          return Effect.succeed(entry);
        }

        return this.deps.analyzeRemoteImageForIndexing(entry.original_url).pipe(
          Effect.map((description) =>
            description ? { ...entry, description } : entry,
          ),
          Effect.catch((error) =>
            this.reportImageFailure({
              ...params,
              entry,
              error,
              stage: "analyze-image",
            }).pipe(Effect.as(entry)),
          ),
        );
      },
      { concurrency: "unbounded" },
    ).pipe(
      Effect.map((media) => ({
        media,
        updated: media.some((entry, index) => entry !== params.media[index]),
      })),
    );
  }

  private persistTwitterProfileMedia(
    params: ProfileMediaParams,
  ): Effect.Effect<boolean, unknown> {
    return Effect.forEach(
      params.media,
      (entry) => this.persistProfileImage(entry, params),
      { concurrency: "unbounded" },
    ).pipe(Effect.map((uploads) => uploads.some(Boolean)));
  }

  /** Whether the image was missing and is stored now. */
  private persistProfileImage(
    entry: TwitterProfileMediaEntry,
    params: ProfileMediaParams,
  ): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const assetPath =
        entry.type === "avatar"
          ? getTwitterProfileAvatarAssetPath(params.entityId)
          : getTwitterProfileBannerAssetPath(params.entityId);

      const assetExists = yield* this.deps.hasStoredImageAssetPath({
        assetPath,
      });
      if (
        assetExists ||
        (entry.type === "banner" && !entry.original_url?.trim())
      ) {
        return false;
      }

      const upload: Effect.Effect<unknown, unknown> =
        entry.type === "avatar"
          ? attemptSync(() =>
              this.deps.buildUnavatarUrl(params.authorHandle),
            ).pipe(
              Effect.flatMap((unavatarUrl) =>
                this.deps.uploadRemoteAvatar({
                  sourceUrls: [entry.original_url, unavatarUrl],
                  assetPath,
                }),
              ),
            )
          : this.deps.uploadTwitterProfileImageAsset({
              media: entry,
              assetPath,
            });
      return yield* upload.pipe(
        Effect.as(true),
        Effect.catch((error) =>
          this.reportImageFailure({
            ...params,
            entry,
            error,
            stage: "upload-image",
          }).pipe(Effect.as(false)),
        ),
      );
    });
  }

  private reportImageFailure(
    params: ProfileMediaParams & {
      entry: TwitterProfileMediaEntry;
      error: unknown;
      stage: "analyze-image" | "upload-image";
    },
  ): Effect.Effect<void> {
    return Effect.sync(() => {
      const { authorHandle, entry, error, stage } = params;
      this.deps.services.logger.error(
        "Failed to enrich Twitter profile image",
        {
          stage,
          imageType: entry.type,
          authorHandle,
          error,
        },
      );
      this.deps.reportAsyncEnrichmentIssue({
        backendSentry: this.deps.services.backendSentry,
        error,
        contentType: "twitterProfile",
        stage,
        entityId: params.entityId,
        userId: params.userId,
        extras: { authorHandle, mediaType: entry.type },
      });
    });
  }
}
