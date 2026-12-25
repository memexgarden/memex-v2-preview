import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { invokeEnrichContentAndEnsureSuccess } from "../../core/utils/internal-function-invocation";
import {
  hydrateLinkedInCompanyForSave,
  hydrateLinkedInPostForSave,
  hydrateLinkedInProfileForSave,
} from "./hydrate-linkedin-content-for-save";
import {
  hydrateFacebookPostForSave,
  hydrateInstagramPostForSave,
  hydrateInstagramProfileForSave,
} from "./hydrate-meta-content-for-save";
import {
  hydrateRedditPostForSave,
  hydrateSubredditForSave,
} from "./hydrate-reddit-content-for-save";
import type { StoredTwitterSaveState } from "./hydrate-twitter-content-for-save";
import {
  hydrateTwitterPostForSave,
  hydrateTwitterProfileForSave,
} from "./hydrate-twitter-content-for-save";
import { hydrateWebContentForSave } from "./hydrate-web-content-for-save";
import {
  hydrateYoutubeChannelForSave,
  hydrateYoutubeVideoForSave,
} from "./hydrate-youtube-content-for-save";
import { isMediaRangeSelectorEntity } from "./is-media-range-selector-entity";
import type {
  FunctionHandlerDeps,
  RumbleChannelContentEntity,
  RumbleContentEntity,
  TiktokContentEntity,
  TweetContentEntity,
} from "./save-content-entity-shared";
import type {
  SaveContentHydration,
  SaveContentHydrationInput,
} from "./save-content-hydration-types";

export type SaveContentHydrationParams = SaveContentHydrationInput & {
  twitter: StoredTwitterSaveState & {
    incomingTwitterMedia: TweetContentEntity["media"];
  };
  pageContentValidated: boolean;
  shouldReturnExistingEntityImmediately: boolean;
  deps: FunctionHandlerDeps;
};

/** Gets the content of a save from its provider, or keeps the stored content. */
export function hydrateSaveContentEntity(
  params: SaveContentHydrationParams,
): Effect.Effect<SaveContentHydration, unknown> {
  return Effect.gen(function* () {
    const hydration = yield* fetchSaveContentEntity(params);
    const { entityData } = hydration;
    if (!isMediaRangeSelectorEntity(entityData)) {
      return hydration;
    }
    const { authUserId, deps } = params;
    return {
      ...hydration,
      entityData:
        yield* deps.pageInteractionsRuntimeWorkflow.enrichment.hydrateMediaRangeSelectorForSave(
          {
            invokeEnrichment: (payload) =>
              invokeEnrichContentAndEnsureSuccess(deps, payload),
            userId: authUserId,
            selector: entityData,
          },
        ),
    };
  });
}

function fetchSaveContentEntity(
  params: SaveContentHydrationParams,
): Effect.Effect<SaveContentHydration, unknown> {
  return Effect.gen(function* () {
    const { payload, contentType, existingEntity } = params;
    if (payload.skipFetchHydration) {
      return { entityData: payload.data };
    }
    if (params.shouldReturnExistingEntityImmediately && existingEntity) {
      return { entityData: existingEntity };
    }
    if (contentType === "web" || contentType === "substack") {
      return yield* hydrateWebContentForSave({ ...params, contentType });
    }
    if (contentType === "facebook") {
      return yield* hydrateFacebookPostForSave(params);
    }
    if (contentType === "instagram") {
      return yield* hydrateInstagramPostForSave(params);
    }
    if (contentType === "linkedin") {
      return yield* hydrateLinkedInPostForSave(params);
    }

    const unchanged = { entityData: params.entityData };
    if (!params.externalId) {
      return unchanged;
    }
    const externalId = params.externalId as string;
    switch (contentType) {
      case "youtube":
      case "youtubeShorts":
        return yield* hydrateYoutubeVideoForSave({ ...params, externalId });
      case "youtubeChannel":
        return (
          (yield* hydrateYoutubeChannelForSave({ ...params, externalId })) ??
          unchanged
        );
      case "reddit":
        return yield* attempt(() =>
          hydrateRedditPostForSave({ ...params, externalId }),
        );
      case "subreddit":
        return yield* attempt(() =>
          hydrateSubredditForSave({ ...params, externalId }),
        );
      case "twitter":
        return yield* hydrateTwitterPostForSave({
          ...params,
          ...params.twitter,
          externalId,
        });
      case "twitterProfile":
        return yield* hydrateTwitterProfileForSave({ ...params, externalId });
      case "linkedinCompany":
        return yield* hydrateLinkedInCompanyForSave({ ...params, externalId });
      case "linkedinProfile":
        return yield* hydrateLinkedInProfileForSave({ ...params, externalId });
      case "instagramProfile":
        return yield* hydrateInstagramProfileForSave({ ...params, externalId });
      case "tiktok":
        return {
          entityData:
            existingEntity?.type === "tiktok"
              ? existingEntity
              : yield* attempt(() =>
                  params.deps.tiktokSaveWorkflow.getTiktokVideoCoreData(
                    externalId,
                    {
                      existingEntity:
                        payload.data as Partial<TiktokContentEntity>,
                    },
                  ),
                ),
        };
      case "rumble":
        return {
          entityData:
            existingEntity?.type === "rumble"
              ? existingEntity
              : yield* attempt(() =>
                  params.deps.socialSaveWorkflow.getRumbleVideoSaveData({
                    incoming: payload.data as Partial<RumbleContentEntity>,
                  }),
                ),
        };
      case "rumbleChannel": {
        const incomingChannel =
          payload.data as Partial<RumbleChannelContentEntity>;
        // Enrichment passes a fully fetched channel; URL saves only carry the URL.
        return {
          entityData:
            existingEntity?.type === "rumbleChannel"
              ? existingEntity
              : incomingChannel.title?.trim() &&
                  incomingChannel.channel_path?.trim()
                ? incomingChannel
                : yield* attempt(() =>
                    params.deps.socialSaveWorkflow.getRumbleChannelSaveData({
                      incoming: incomingChannel,
                    }),
                  ),
        };
      }
      default:
        return unchanged;
    }
  });
}
