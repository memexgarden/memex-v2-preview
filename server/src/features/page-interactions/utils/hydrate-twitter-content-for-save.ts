import { getPreferredString } from "./get-preferred-string";
import { mergeTwitterMedia } from "./merge-twitter-media";
import { needsTwitterProfileMetadataRefresh } from "./needs-twitter-profile-metadata-refresh";
import type {
  FunctionHandlerDeps,
  TweetContentEntity,
  TwitterProfileContentEntity,
} from "./save-content-entity-shared";
import type {
  SaveContentHydration,
  SaveContentHydrationInput,
} from "./save-content-hydration-types";

/** The stored form of an X post before a save, and what the save must do with it. */
export type StoredTwitterSaveState = {
  storedEntity: TweetContentEntity | null;
  shouldRefreshMetadata: boolean;
};

export async function hydrateTwitterPostForSave(
  params: Omit<SaveContentHydrationInput, "externalId"> &
    StoredTwitterSaveState & {
      externalId: string;
      incomingTwitterMedia: TweetContentEntity["media"];
      deps: FunctionHandlerDeps;
    },
): Promise<SaveContentHydration> {
  const { payload, externalId, storedEntity, incomingTwitterMedia, deps } =
    params;
  if (storedEntity && !params.shouldRefreshMetadata) {
    const storedQuotedTweetEntity =
      await deps.storage.pageInteractions.loadStoredQuotedTweet(
        storedEntity.quote_tweet,
      );
    return {
      entityData: storedEntity,
      ...(storedQuotedTweetEntity
        ? { fetchedEntities: [storedQuotedTweetEntity] }
        : {}),
    };
  }

  const { entity: tweetData, quotedTweetExternalId } =
    await deps.socialSaveWorkflow.getTweetSaveData(
      externalId,
      deps,
      payload.provider,
      payload.prefetchedXPost,
    );
  const quotedTweetSave =
    deps.pageInteractionsRuntimeWorkflow.saveQuotedTweetViaSaveFlow({
      quotedTweetExternalId,
      parentTweetExternalId: externalId,
      saveContentEntity: params.saveReferencedContent,
      provider: payload.provider,
      parentPrefetchedXPost: payload.prefetchedXPost,
    });
  const quotedTweetContentEntityId = quotedTweetSave?.contentEntityId ?? null;
  const pendingQuotedTweetSave = quotedTweetSave?.saved ?? null;
  const fetchedMedia = mergeTwitterMedia({
    baseMedia: tweetData.media,
    incomingMedia: incomingTwitterMedia,
  });
  const entityData = {
    ...storedEntity,
    ...tweetData,
    ...(quotedTweetContentEntityId
      ? { quote_tweet: quotedTweetContentEntityId }
      : {}),
    media: storedEntity
      ? mergeTwitterMedia({
          baseMedia: storedEntity.media ?? [],
          incomingMedia: fetchedMedia,
        })
      : fetchedMedia,
  };
  return {
    entityData,
    pendingQuotedTweetSave,
    ...(storedEntity ? { metadataToRefresh: entityData } : {}),
  };
}

export async function hydrateTwitterProfileForSave(
  params: Omit<SaveContentHydrationInput, "externalId"> & {
    externalId: string;
    deps: FunctionHandlerDeps;
  },
): Promise<SaveContentHydration> {
  const { payload, externalId, existingEntity, deps } = params;
  const existingTwitterProfileEntity =
    existingEntity?.type === "twitterProfile" ? existingEntity : null;
  if (
    existingTwitterProfileEntity &&
    !needsTwitterProfileMetadataRefresh(existingTwitterProfileEntity)
  ) {
    return { entityData: existingTwitterProfileEntity };
  }

  const requestedHandle =
    getPreferredString(
      (payload.data as Partial<TwitterProfileContentEntity>).author_handle,
      externalId,
    ) ?? externalId;
  const twitterProfileData =
    await deps.socialSaveWorkflow.getTwitterProfileData(
      requestedHandle,
      deps,
      payload.provider,
      payload.prefetchedXProfile,
    );
  if (!existingTwitterProfileEntity) {
    return { entityData: twitterProfileData };
  }
  const entityData = {
    ...existingTwitterProfileEntity,
    ...twitterProfileData,
    id: existingTwitterProfileEntity.id,
  };
  return { entityData, metadataToRefresh: entityData };
}
