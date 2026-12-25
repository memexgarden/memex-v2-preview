import { Effect } from "effect";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type {
  AvatarMediaEntry,
  RumbleChannelContentEntity,
  RumbleContentEntity,
} from "@app/common/features/page-interactions/types";
import { getRumbleChannelExternalIdFromUrl } from "@app/common/features/social-media/utils/rumble-url";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { reportAsyncEnrichmentIssue } from "../../core/utils/async-enrichment-error-reporting";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { EnrichmentStopOptions } from "../../core/utils/deferred-enrichment";
import {
  getRumbleChannelAvatarAssetPath,
  getRumbleVideoThumbnailAssetPath,
} from "../utils/image-assets";
import { toRumbleChannelEntity } from "~/features/core/utils/to-rumble-channel-entity";

export interface EnrichRumbleContentInput {
  entity_id: string;
  waitForEnrichment?: boolean;
}

function getChannelAvatarUrl(
  channel: Partial<RumbleChannelContentEntity> | null | undefined,
): string | undefined {
  return channel?.media
    ?.find((entry): entry is AvatarMediaEntry => entry.type === "avatar")
    ?.original_url?.trim();
}

function hasStoredAsset(
  deps: FunctionHandlerDeps,
  assetPath: string,
): Effect.Effect<boolean, unknown> {
  return attempt(async () =>
    deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath({
      deps,
      assetPath,
    }),
  );
}

/**
 * Stores a channel avatar in our image storage under the channel entity id.
 * Returns whether it uploaded one.
 */
function storeRumbleChannelAvatar(params: {
  deps: FunctionHandlerDeps;
  channelContentId: string;
  avatarUrl: string | undefined;
}): Effect.Effect<boolean> {
  const { channelContentId, deps } = params;
  const avatarUrl = params.avatarUrl?.trim();
  if (!avatarUrl) return Effect.succeed(false);
  const assetPath = getRumbleChannelAvatarAssetPath(channelContentId);
  return Effect.gen(function* () {
    if (yield* hasStoredAsset(deps, assetPath)) return false;
    yield* attemptWrite(async () =>
      deps.socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources(
        { deps, sourceUrls: [avatarUrl], assetPath },
      ),
    );
    return true;
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        reportAsyncEnrichmentIssue({
          backendSentry: deps.services.backendSentry,
          error,
          contentType: "rumbleChannel",
          stage: "download-rumble-channel-avatar",
          entityId: channelContentId,
          userId: deps.userId,
          extras: { originalUrl: avatarUrl, assetPath },
        });
        return false;
      }),
    ),
  );
}

/**
 * Stores the video thumbnail as a global image asset keyed by the video's
 * entity id and records it in `thumbnail.asset_id`. Returns the media to
 * persist when it changed.
 */
function storeRumbleVideoThumbnail(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  metadata: Partial<RumbleContentEntity>;
}): Effect.Effect<RumbleContentEntity["media"] | undefined> {
  const { deps, entityId, metadata } = params;
  const media = Array.isArray(metadata.media) ? metadata.media : [];
  const videoIndex = media.findIndex((entry) => entry.type === "video");
  const video = videoIndex >= 0 ? media[videoIndex] : undefined;
  const thumbnail = video?.type === "video" ? video.thumbnail : undefined;
  const thumbnailUrl = thumbnail?.original_url?.trim();
  if (!video || !thumbnail || !thumbnailUrl) return Effect.succeed(undefined);

  const assetPath = getRumbleVideoThumbnailAssetPath(entityId);
  const nextMedia = media.map((entry, index) =>
    index === videoIndex
      ? { ...video, thumbnail: { ...thumbnail, asset_id: entityId } }
      : entry,
  );
  return Effect.gen(function* () {
    if (yield* hasStoredAsset(deps, assetPath)) {
      return thumbnail.asset_id === entityId ? undefined : nextMedia;
    }
    yield* attemptWrite(async () =>
      deps.mediaEnrichmentWorkflow.uploadRemoteImageWithRailwayFallback({
        deps,
        sourceUrl: thumbnailUrl,
        storagePath: `images/${assetPath}`,
        contentType: "rumble",
        entityId,
        userId: deps.userId ?? undefined,
        optimizeStage: "optimize-rumble-thumbnail",
        fetchFailureMessage: "Rumble thumbnail fetch failed",
      }),
    );
    return nextMedia;
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        reportAsyncEnrichmentIssue({
          backendSentry: deps.services.backendSentry,
          error,
          contentType: "rumble",
          stage: "download-rumble-thumbnail",
          entityId,
          userId: deps.userId,
          extras: { originalUrl: thumbnailUrl, assetPath },
        });
        return undefined;
      }),
    ),
  );
}

/**
 * Saves the video's author as a shared `rumbleChannel` entity and links it
 * back through `channel_content_id`. An existing channel entity is reused
 * without fetching the channel page again.
 */
function ensureRumbleChannelSaved(
  deps: FunctionHandlerDeps,
  authorUrl: string,
): Effect.Effect<{ channelContentId?: string; avatarUrl?: string }, unknown> {
  const externalId = getRumbleChannelExternalIdFromUrl(authorUrl);
  if (!externalId) return Effect.succeed({});

  return Effect.gen(function* () {
    const existingChannel = yield* attempt(async () =>
      deps.storage.pageInteractions.getContentEntityByExternalId(
        externalId,
        deps.userId ?? "",
      ),
    );
    if (existingChannel?.type === "rumbleChannel") {
      return {
        channelContentId: existingChannel.id,
        avatarUrl: getChannelAvatarUrl(existingChannel),
      };
    }

    const channel = toRumbleChannelEntity(
      yield* attempt(async () => deps.services.rumble.fetchChannel(authorUrl)),
    );
    const saved = yield* Effect.uninterruptible(
      attempt(async () =>
        deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
          { data: channel, skipUserLibrary: true, skipBilling: true },
          deps,
        ),
      ),
    );
    return {
      channelContentId: (saved.entity as { id?: string }).id,
      avatarUrl: getChannelAvatarUrl(channel),
    };
  });
}

function getRumbleRow(deps: FunctionHandlerDeps, entityId: string) {
  return attempt(async () =>
    deps.storage.contentEnrichment.getContentEntity(entityId),
  );
}

function enrichRumbleContentEffect(
  payload: EnrichRumbleContentInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<EnrichContentOutput, unknown> {
  return Effect.gen(function* () {
    const row = yield* getRumbleRow(deps, payload.entity_id);
    if (!row || row.type !== "rumble") {
      return {
        success: true,
        updated: false,
        message: "No-op: Rumble video not found",
      };
    }

    const metadata = (row.metadata ?? {}) as Partial<RumbleContentEntity>;
    const media = yield* storeRumbleVideoThumbnail({
      deps,
      entityId: row.id,
      metadata,
    });
    let patch: Partial<RumbleContentEntity> = media ? { media } : {};
    let message: string | undefined;

    const authorUrl = metadata.author_url?.trim();
    if (metadata.channel_content_id) {
      yield* storeRumbleChannelAvatar({
        deps,
        channelContentId: metadata.channel_content_id,
        avatarUrl: metadata.channel_avatar_url,
      });
    } else if (authorUrl) {
      const { channelContentId, avatarUrl } = yield* ensureRumbleChannelSaved(
        deps,
        authorUrl,
      ).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            reportAsyncEnrichmentIssue({
              backendSentry: deps.services.backendSentry,
              error,
              contentType: "rumble",
              stage: "save-rumble-channel",
              entityId: row.id,
              userId: deps.userId,
              extras: { authorUrl },
            });
            message = "Rumble channel could not be saved";
            return { channelContentId: undefined, avatarUrl: undefined };
          }),
        ),
      );
      if (channelContentId) {
        patch = {
          ...patch,
          channel_content_id: channelContentId,
          ...(avatarUrl ? { channel_avatar_url: avatarUrl } : {}),
        };
        yield* storeRumbleChannelAvatar({ deps, channelContentId, avatarUrl });
      }
    }

    const updated = Object.keys(patch).length > 0;
    if (updated) {
      yield* Effect.uninterruptible(
        attempt(async () =>
          deps.storage.pageInteractions.patchContentEntityMetadata({
            contentEntityId: row.id,
            patch,
          }),
        ),
      );
    }
    return {
      success: true,
      updated,
      ...(message ? { message } : {}),
      ...(updated && payload.waitForEnrichment
        ? {
            entity: {
              ...metadata,
              ...patch,
              id: row.id,
              type: "rumble",
            } as RumbleContentEntity,
          }
        : {}),
    };
  });
}

export function enrichRumbleContent(
  payload: EnrichRumbleContentInput,
  deps: FunctionHandlerDeps,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentOutput> {
  return runBoundaryEffect(enrichRumbleContentEffect(payload, deps), options);
}

/** Stores the avatar of a Rumble channel saved on its own. */
export function enrichRumbleChannelContent(
  payload: EnrichRumbleContentInput,
  deps: FunctionHandlerDeps,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentOutput> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const row = yield* getRumbleRow(deps, payload.entity_id);
      if (!row || row.type !== "rumbleChannel") {
        return {
          success: true,
          updated: false,
          message: "No-op: Rumble channel not found",
        };
      }
      const updated = yield* storeRumbleChannelAvatar({
        deps,
        channelContentId: row.id,
        avatarUrl: getChannelAvatarUrl(
          row.metadata as Partial<RumbleChannelContentEntity> | null,
        ),
      });
      return { success: true, updated };
    }),
    options,
  );
}
