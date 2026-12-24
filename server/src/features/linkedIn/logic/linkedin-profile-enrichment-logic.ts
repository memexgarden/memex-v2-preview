import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  AvatarMediaEntry,
  BannerMediaEntry,
  LinkedInCompanyContentEntity,
  LinkedInProfileContentEntity,
} from "@app/common/features/page-interactions/types";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { reportAsyncEnrichmentIssue } from "../../core/utils/async-enrichment-error-reporting";
import {
  getLinkedInCompanyBannerAssetPath,
  getLinkedInCompanyLogoAssetPath,
  getLinkedInProfileAvatarAssetPath,
  getLinkedInProfileBannerAssetPath,
} from "../utils/image-assets";
import type { EnrichLinkedInProfileContentInput } from "../types";

type LinkedInProfileMediaEntry = AvatarMediaEntry | BannerMediaEntry;
type LinkedInProfileLikeType = "linkedinProfile" | "linkedinCompany";

function getLinkedInProfileImageAssetPath(params: {
  contentType: LinkedInProfileLikeType;
  entityId: string;
  mediaType: LinkedInProfileMediaEntry["type"];
}): string {
  if (params.contentType === "linkedinCompany") {
    return params.mediaType === "avatar"
      ? getLinkedInCompanyLogoAssetPath(params.entityId)
      : getLinkedInCompanyBannerAssetPath(params.entityId);
  }
  return params.mediaType === "avatar"
    ? getLinkedInProfileAvatarAssetPath(params.entityId)
    : getLinkedInProfileBannerAssetPath(params.entityId);
}

function toLinkedInProfileMetadata(
  metadata: unknown,
): Partial<LinkedInProfileContentEntity> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Partial<LinkedInProfileContentEntity>;
}

function buildLinkedInProfileOutput(params: {
  rowId: string;
  contentType: LinkedInProfileLikeType;
  metadata: Partial<LinkedInProfileContentEntity>;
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
            type: params.contentType,
          } as LinkedInProfileContentEntity | LinkedInCompanyContentEntity,
        }
      : {}),
  };
}

function stripStoredAssetFields(
  entry: LinkedInProfileMediaEntry,
): LinkedInProfileMediaEntry {
  const { asset_id: _assetId, storage_path: _storagePath, ...rest } = entry;
  return rest;
}

type LinkedInProfileEnrichmentLogicDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "linkedIn">;
  services: Pick<FunctionHandlerDeps["services"], "backendSentry">;
  hasStoredImageAssetPath: (assetPath: string) => Promise<boolean>;
  uploadRemoteProfileImageAssetFromSources: (params: {
    sourceUrls: string[];
    assetPath: string;
  }) => Promise<unknown>;
};

export class LinkedInProfileEnrichmentLogic extends Logic<
  LinkedInProfileEnrichmentLogicDeps,
  Record<string, never>
> {
  constructor(deps: LinkedInProfileEnrichmentLogicDeps) {
    super({ deps, initialState: {} });
  }

  /** Gives whether it uploaded an image. */
  private storeProfileImage(params: {
    userId: string | null;
    contentType: LinkedInProfileLikeType;
    entityId: string;
    entry: LinkedInProfileMediaEntry;
  }): Effect.Effect<boolean> {
    const { contentType, entityId, entry } = params;
    const sourceUrl = entry.original_url;
    if (!sourceUrl?.trim()) return Effect.succeed(false);
    const assetPath = getLinkedInProfileImageAssetPath({
      contentType,
      entityId,
      mediaType: entry.type,
    });
    return Effect.gen({ self: this }, function* () {
      if (yield* attempt(() => this.deps.hasStoredImageAssetPath(assetPath))) {
        return false;
      }
      yield* attempt(async () =>
        this.deps.uploadRemoteProfileImageAssetFromSources({
          sourceUrls: [sourceUrl],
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
            contentType,
            stage: "download-linkedin-profile-image",
            entityId,
            userId: params.userId,
            extras: {
              mediaType: entry.type,
              originalUrl: sourceUrl,
              assetPath,
            },
          });
          return false;
        }),
      ),
    );
  }

  /**
   * Stores the avatar and banner of a LinkedIn profile, or the logo and banner
   * of a LinkedIn company, in our image storage under the entity id.
   */
  enrichLinkedInProfileContent(
    payload: EnrichLinkedInProfileContentInput,
    userId: string | null,
  ): Effect.Effect<EnrichContentOutput, unknown> {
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

      if (
        !row ||
        (row.type !== "linkedinProfile" && row.type !== "linkedinCompany")
      ) {
        return {
          success: true,
          updated: false,
          message: "No-op: LinkedIn profile entity not found",
        };
      }
      const contentType: LinkedInProfileLikeType = row.type;

      const metadata = toLinkedInProfileMetadata(row.metadata);
      const profileMedia = (
        Array.isArray(metadata.media) ? metadata.media : []
      ).filter(
        (entry): entry is LinkedInProfileMediaEntry =>
          entry.type === "avatar" || entry.type === "banner",
      );

      if (profileMedia.length === 0) {
        return buildLinkedInProfileOutput({
          rowId: row.id,
          contentType,
          metadata,
          updated: false,
          message: "No-op: linkedin profile has no media to enrich",
          includeEntity: payload.waitForEnrichment,
        });
      }

      const uploads = yield* Effect.forEach(
        profileMedia,
        (entry) =>
          this.storeProfileImage({
            userId,
            contentType,
            entityId: row.id,
            entry,
          }),
        { concurrency: "unbounded" },
      );
      const updated = uploads.includes(true);

      const nextMetadata: Partial<LinkedInProfileContentEntity> = {
        ...metadata,
        media: profileMedia.map(stripStoredAssetFields),
      };

      return buildLinkedInProfileOutput({
        rowId: row.id,
        contentType,
        metadata: nextMetadata,
        updated,
        message: updated
          ? undefined
          : "No-op: linkedin profile media already enriched",
        includeEntity: payload.waitForEnrichment,
      });
    });
  }
}
