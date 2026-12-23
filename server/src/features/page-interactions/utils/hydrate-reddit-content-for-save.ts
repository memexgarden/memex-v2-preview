import { fetchSubredditByNameForSave } from "./fetch-subreddit-by-name-for-save";
import { hasHydratedRedditMetadata } from "./has-hydrated-reddit-metadata";
import { normalizeRedditEntityForSave } from "./normalize-reddit-entity-for-save";
import { normalizeSubredditEntityForSave } from "./normalize-subreddit-entity-for-save";
import { resolveRedditUrl } from "./resolve-reddit-url";
import { resolveSubredditName } from "./resolve-subreddit-name";
import type {
  FetchSubredditByNameResult,
  FunctionHandlerDeps,
  RedditContentEntity,
  SubredditContentEntity,
} from "./save-content-entity-shared";
import type {
  SaveContentHydration,
  SaveContentHydrationInput,
} from "./save-content-hydration-types";
import { shouldRefreshRedditMetadata } from "./should-refresh-reddit-metadata";
import { shouldRefreshSubredditMetadata } from "./should-refresh-subreddit-metadata";

export async function hydrateRedditPostForSave(
  params: Omit<SaveContentHydrationInput, "externalId"> & {
    externalId: string;
    deps: Pick<FunctionHandlerDeps, "services">;
  },
): Promise<SaveContentHydration> {
  const { payload, externalId, existingEntity, deps } = params;
  const incomingRedditData = payload.data as Partial<RedditContentEntity>;
  if (hasHydratedRedditMetadata(incomingRedditData)) {
    return {
      entityData: normalizeRedditEntityForSave(incomingRedditData),
      ...(shouldRefreshRedditMetadata(existingEntity)
        ? {
            metadataToRefresh: normalizeRedditEntityForSave(incomingRedditData),
          }
        : {}),
    };
  }
  if (existingEntity && !shouldRefreshRedditMetadata(existingEntity)) {
    return { entityData: existingEntity };
  }

  const redditData = await deps.services.reddit.fetchPostByUrl(
    resolveRedditUrl(incomingRedditData, externalId),
  );
  const entityData = normalizeRedditEntityForSave({
    ...redditData.entity,
    external_id: externalId,
  });
  return {
    entityData,
    ...(existingEntity ? { metadataToRefresh: entityData } : {}),
  };
}

export async function hydrateSubredditForSave(
  params: Omit<SaveContentHydrationInput, "externalId"> & {
    externalId: string;
    deps: FunctionHandlerDeps;
  },
): Promise<SaveContentHydration> {
  const { payload, externalId, existingEntity, authUserId, deps } = params;
  const incomingSubredditData = payload.data as Partial<SubredditContentEntity>;
  if (existingEntity && !shouldRefreshSubredditMetadata(existingEntity)) {
    return { entityData: existingEntity };
  }

  const subredditName = resolveSubredditName({
    entity: incomingSubredditData,
    externalId,
  });
  let subredditData: FetchSubredditByNameResult | null = null;
  try {
    subredditData = await fetchSubredditByNameForSave(deps, subredditName);
  } catch (error) {
    deps.services.backendSentry.captureException(error, {
      context: "save-content-entity subreddit metadata hydration failed",
      extras: {
        externalId,
        subredditName,
        userId: authUserId || null,
      },
    });
  }
  const entityData = normalizeSubredditEntityForSave({
    entity: {
      ...(subredditData?.entity ?? {}),
      ...incomingSubredditData,
    },
    externalId,
  });
  return {
    entityData,
    ...(existingEntity ? { metadataToRefresh: entityData } : {}),
  };
}
