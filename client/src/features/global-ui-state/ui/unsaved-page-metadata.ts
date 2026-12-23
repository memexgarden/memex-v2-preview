import { Effect } from "effect";
import type {
  ContentEntity,
  TweetContentEntity,
} from "@app/common/features/page-interactions/types";
import { normalizeCurrentPageTitle } from "@/features/core/utils/current-page-title";
import type { CachedContentEntity } from "./base-global-ui-logic";
import type {
  ContentScriptGlobalUIState,
  Dependencies,
} from "./content-script-logic-types";

type UnsavedEntityState = Pick<
  ContentScriptGlobalUIState,
  "contentEntities" | "currentContentEntity"
>;

type MetadataStateDeps = {
  getState(): UnsavedEntityState;
  setState(updates: Pick<ContentScriptGlobalUIState, "contentEntities">): void;
};

type YoutubeMetadataDeps = MetadataStateDeps & {
  services: Pick<
    Dependencies["services"],
    "globalUIBrowser" | "contentExtraction"
  >;
};

type TwitterMetadataDeps = MetadataStateDeps & {
  services: Pick<Dependencies["services"], "twitter">;
};

/** The page load that starts this read must interrupt it when it ends. */
export function hydrateUnsavedYoutubeMetadata(
  deps: YoutubeMetadataDeps,
  params: {
    contentId: ContentEntity["id"];
    externalId: string;
    url: string;
    previousTitle?: string;
  },
): Effect.Effect<void> {
  return Effect.all(
    [
      deps.services.globalUIBrowser.waitForYouTubeTitle(params.previousTitle),
      Effect.tryPromise({
        try: () => deps.services.contentExtraction.getPageMetadata(),
        catch: (error) => error,
      }),
    ],
    { concurrency: "unbounded" },
  ).pipe(
    Effect.flatMap(([title, pageMetadata]) =>
      Effect.try({
        try: () => {
          const currentEntity =
            deps.getState().contentEntities[params.contentId];
          if (
            deps.getState().currentContentEntity !== params.contentId ||
            (currentEntity?.type !== "youtube" &&
              currentEntity?.type !== "youtubeShorts") ||
            currentEntity.external_id !== params.externalId ||
            currentEntity.unsaved !== true
          ) {
            return;
          }

          deps.setState({
            contentEntities: {
              ...deps.getState().contentEntities,
              [params.contentId]: {
                ...currentEntity,
                title:
                  normalizeCurrentPageTitle(title) ||
                  normalizeCurrentPageTitle(pageMetadata.title) ||
                  currentEntity.title,
                description:
                  pageMetadata.description ?? currentEntity.description,
                published_at:
                  pageMetadata.published_at ?? currentEntity.published_at,
                url: pageMetadata.url || params.url,
              } as CachedContentEntity,
            },
          });
        },
        catch: (error) => error,
      }),
    ),
    // Metadata refresh is best-effort.
    Effect.catch(() => Effect.void),
  );
}

/** The page load that starts this read must interrupt it when it ends. */
export function hydrateUnsavedTwitterMetadata(
  deps: TwitterMetadataDeps,
  params: {
    contentId: ContentEntity["id"];
    externalId: string;
  },
): Effect.Effect<void, unknown> {
  return deps.services.twitter.waitForTweetMetadata(params.externalId).pipe(
    Effect.flatMap((tweetMetadata) =>
      Effect.try({
        try: () => {
          if (!tweetMetadata) {
            return;
          }

          const currentEntity =
            deps.getState().contentEntities[params.contentId];
          if (
            deps.getState().currentContentEntity !== params.contentId ||
            currentEntity?.type !== "twitter" ||
            currentEntity.external_id !== params.externalId ||
            currentEntity.unsaved !== true
          ) {
            return;
          }

          const currentTweet = currentEntity as CachedContentEntity &
            Partial<TweetContentEntity>;
          deps.setState({
            contentEntities: {
              ...deps.getState().contentEntities,
              [params.contentId]: {
                ...currentTweet,
                ...tweetMetadata,
                title: tweetMetadata.title ?? tweetMetadata.text,
                media: currentTweet.media ?? [],
              } as CachedContentEntity,
            },
          });
        },
        catch: (error) => error,
      }),
    ),
  );
}
