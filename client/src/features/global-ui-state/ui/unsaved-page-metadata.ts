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
  /** The signal of the page load that started the metadata read. */
  signal: AbortSignal;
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

export async function hydrateUnsavedYoutubeMetadata(
  deps: YoutubeMetadataDeps,
  params: {
    contentId: ContentEntity["id"];
    externalId: string;
    url: string;
    previousTitle?: string;
  },
): Promise<void> {
  try {
    const [title, pageMetadata] = await Promise.all([
      deps.services.globalUIBrowser.waitForYouTubeTitle(params.previousTitle),
      deps.services.contentExtraction.getPageMetadata(),
    ]);
    if (deps.signal.aborted) {
      return;
    }
    const currentEntity = deps.getState().contentEntities[params.contentId];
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
          description: pageMetadata.description ?? currentEntity.description,
          published_at: pageMetadata.published_at ?? currentEntity.published_at,
          url: pageMetadata.url || params.url,
        } as CachedContentEntity,
      },
    });
  } catch {
    // Metadata refresh is best-effort.
  }
}

export async function hydrateUnsavedTwitterMetadata(
  deps: TwitterMetadataDeps,
  params: {
    contentId: ContentEntity["id"];
    externalId: string;
  },
): Promise<void> {
  const tweetMetadata = await deps.services.twitter.waitForTweetMetadata(
    params.externalId,
  );
  if (deps.signal.aborted || !tweetMetadata) {
    return;
  }

  const currentEntity = deps.getState().contentEntities[params.contentId];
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
}
