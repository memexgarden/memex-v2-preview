import { Effect } from "effect";
import { attemptSync } from "../../core/utils/attempt";
import { hasHydratedRedditMetadata } from "./has-hydrated-reddit-metadata";
import { normalizeRedditEntityForSave } from "./normalize-reddit-entity-for-save";
import { normalizeSubredditEntityForSave } from "./normalize-subreddit-entity-for-save";
import { resolveRedditUrl } from "./resolve-reddit-url";
import { resolveSubredditName } from "./resolve-subreddit-name";
import type {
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

export function hydrateRedditPostForSave(
  params: Omit<SaveContentHydrationInput, "externalId"> & {
    externalId: string;
    deps: Pick<FunctionHandlerDeps, "services">;
  },
): Effect.Effect<SaveContentHydration, unknown> {
  return Effect.gen(function* () {
    const { payload, externalId, existingEntity, deps } = params;
    const incomingRedditData = payload.data as Partial<RedditContentEntity>;
    if (hasHydratedRedditMetadata(incomingRedditData)) {
      return {
        entityData: normalizeRedditEntityForSave(incomingRedditData),
        ...(shouldRefreshRedditMetadata(existingEntity)
          ? {
              metadataToRefresh:
                normalizeRedditEntityForSave(incomingRedditData),
            }
          : {}),
      };
    }
    if (existingEntity && !shouldRefreshRedditMetadata(existingEntity)) {
      return { entityData: existingEntity };
    }

    const url = yield* attemptSync(() =>
      resolveRedditUrl(incomingRedditData, externalId),
    );
    const redditData = yield* deps.services.reddit.fetchPostByUrl(url);
    const entityData = normalizeRedditEntityForSave({
      ...redditData.entity,
      external_id: externalId,
    });
    return {
      entityData,
      ...(existingEntity ? { metadataToRefresh: entityData } : {}),
    };
  });
}

export function hydrateSubredditForSave(
  params: Omit<SaveContentHydrationInput, "externalId"> & {
    externalId: string;
    deps: FunctionHandlerDeps;
  },
): Effect.Effect<SaveContentHydration, unknown> {
  return Effect.gen(function* () {
    const { payload, externalId, existingEntity, authUserId, deps } = params;
    const incomingSubredditData =
      payload.data as Partial<SubredditContentEntity>;
    if (existingEntity && !shouldRefreshSubredditMetadata(existingEntity)) {
      return { entityData: existingEntity };
    }

    const subredditName = yield* attemptSync(() =>
      resolveSubredditName({
        entity: incomingSubredditData,
        externalId,
      }),
    );
    const subredditData = yield* deps.services.reddit
      .fetchSubredditByName(subredditName)
      .pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            deps.services.backendSentry.captureException(error, {
              context:
                "save-content-entity subreddit metadata hydration failed",
              extras: { externalId, subredditName, userId: authUserId || null },
            });
            return null;
          }),
        ),
      );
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
  });
}
