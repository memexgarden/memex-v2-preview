import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { buildYoutubeEntityForSave } from "./build-youtube-entity-for-save";
import { hasPlayableYoutubeMedia } from "./has-playable-youtube-media";
import { hasYoutubeChannelSeedMetadata } from "./has-youtube-channel-seed-metadata";
import { isIndexedYoutubeEntityForSave } from "./is-indexed-youtube-entity-for-save";
import { needsYoutubeChannelMetadataRefresh } from "./needs-youtube-channel-metadata-refresh";
import type {
  FunctionHandlerDeps,
  YoutubeChannelContentEntity,
  YoutubeContentEntity,
  YoutubeVideoLikeContentEntity,
} from "./save-content-entity-shared";
import { mapSharedContentIdDeterministic } from "./save-content-entity-shared";
import type {
  SaveContentHydration,
  SaveContentHydrationInput,
} from "./save-content-hydration-types";

export function hydrateYoutubeVideoForSave(
  params: Omit<SaveContentHydrationInput, "externalId"> & {
    externalId: string;
    deps: FunctionHandlerDeps;
  },
): Effect.Effect<SaveContentHydration, unknown> {
  return Effect.gen(function* () {
    const {
      payload,
      contentType,
      externalId,
      existingEntity,
      authUserId,
      deps,
    } = params;
    const existingYoutubeEntity =
      existingEntity?.type === "youtube" ||
      existingEntity?.type === "youtubeShorts"
        ? existingEntity
        : null;
    const youtubeContentType =
      contentType === "youtubeShorts" ? "youtubeShorts" : "youtube";
    const incomingYoutubeEntity =
      payload.data as Partial<YoutubeVideoLikeContentEntity>;
    const youtubeContentEntityId =
      existingYoutubeEntity?.id ??
      (yield* attempt(() =>
        mapSharedContentIdDeterministic({
          type: "youtube",
          externalId: externalId as string,
        }),
      ));
    if (
      existingYoutubeEntity &&
      isIndexedYoutubeEntityForSave(existingYoutubeEntity) &&
      existingYoutubeEntity.type === youtubeContentType
    ) {
      return { entityData: existingYoutubeEntity };
    }
    const youtubeMetadata: Partial<YoutubeContentEntity> =
      yield* deps.youtubeSaveEnrichmentWorkflow
        .getYoutubeMetadataAndTranscriptForSave({
          deps,
          youtubeId: externalId,
          contentEntityId: youtubeContentEntityId,
          currentEntity: {
            ...(existingYoutubeEntity ?? {}),
            id: youtubeContentEntityId,
          },
        })
        .pipe(
          Effect.mapError((error) => {
            // The provider's response (its account and key details) stays
            // in the error system; the client gets a short message only.
            deps.services.backendSentry.captureException(error, {
              context: "save-content-entity youtube metadata fetch failed",
              extras: {
                externalId,
                userId: authUserId || null,
              },
            });
            return new Error(
              "Couldn't save this video right now. Please try again later.",
            );
          }),
        );
    if (
      hasPlayableYoutubeMedia(existingYoutubeEntity?.media) &&
      !hasPlayableYoutubeMedia(youtubeMetadata.media)
    ) {
      youtubeMetadata.media = existingYoutubeEntity?.media;
    }
    return {
      entityData: buildYoutubeEntityForSave({
        type: youtubeContentType,
        externalId: externalId as string,
        incomingEntity: incomingYoutubeEntity,
        existingEntity: existingYoutubeEntity,
        resolvedEntity: youtubeMetadata,
      }),
    };
  });
}

export function hydrateYoutubeChannelForSave(
  params: Omit<SaveContentHydrationInput, "externalId"> & {
    externalId: string;
    deps: FunctionHandlerDeps;
  },
): Effect.Effect<SaveContentHydration | null, unknown> {
  return Effect.gen(function* () {
    const { payload, externalId, existingEntity, authUserId, deps } = params;
    const { storage } = deps;
    const incomingYoutubeChannelEntity =
      payload.data as Partial<YoutubeChannelContentEntity>;
    const existingYoutubeChannelEntity =
      existingEntity?.type === "youtubeChannel" ? existingEntity : null;
    if (hasYoutubeChannelSeedMetadata(incomingYoutubeChannelEntity)) {
      const entityData = {
        ...(existingYoutubeChannelEntity ?? {}),
        ...incomingYoutubeChannelEntity,
        type: "youtubeChannel",
        external_id: externalId as string,
      } satisfies Partial<YoutubeChannelContentEntity>;
      return {
        entityData,
        ...(existingYoutubeChannelEntity
          ? { metadataToRefresh: entityData }
          : {}),
      };
    }
    if (needsYoutubeChannelMetadataRefresh(existingYoutubeChannelEntity)) {
      const fetchedChannelData =
        yield* deps.youtubeSaveEnrichmentWorkflow.getYoutubeChannelData(
          externalId as string,
          deps,
        );
      const fetchedExternalId = fetchedChannelData.external_id;
      const canonicalExistingEntity =
        fetchedExternalId &&
        fetchedExternalId !== existingYoutubeChannelEntity?.external_id
          ? yield* attempt(() =>
              storage.pageInteractions.getContentEntityByExternalId(
                fetchedExternalId,
                authUserId,
              ),
            )
          : existingYoutubeChannelEntity;

      if (
        canonicalExistingEntity?.type === "youtubeChannel" &&
        !needsYoutubeChannelMetadataRefresh(canonicalExistingEntity)
      ) {
        return { entityData: canonicalExistingEntity };
      }
      const entityData = {
        ...(canonicalExistingEntity?.type === "youtubeChannel"
          ? canonicalExistingEntity
          : {}),
        ...fetchedChannelData,
        ...(canonicalExistingEntity?.type === "youtubeChannel"
          ? { id: canonicalExistingEntity.id }
          : {}),
      };
      return {
        entityData,
        ...(canonicalExistingEntity?.type === "youtubeChannel"
          ? { metadataToRefresh: entityData }
          : {}),
      };
    }
    return existingYoutubeChannelEntity
      ? { entityData: existingYoutubeChannelEntity }
      : null;
  });
}
