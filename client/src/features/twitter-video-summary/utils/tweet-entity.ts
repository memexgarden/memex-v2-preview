import type { ContentScriptServicesDeps } from "@/features/core/live/services/content-script/types";
import type { TweetContentEntity } from "@app/common/features/page-interactions/types";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";

const DEFAULT_TWEET_TEXT = "X video";
const DEFAULT_TWEET_AUTHOR = "X";
const DEFAULT_TWEET_AUTHOR_HANDLE = "x";

interface TweetEntityDeps {
  bgModules: {
    pageInteractions: Pick<
      ContentScriptServicesDeps["bgModules"]["pageInteractions"],
      "getContentInfoByExternalId"
    >;
  };
}

export async function resolveTweetEntity(
  deps: TweetEntityDeps,
  params: {
    article: Element;
    tweetUrl: string;
  },
): Promise<TweetContentEntity & { unsaved: boolean }> {
  const externalId = getContentIdForUrl(params.tweetUrl);
  const contentInfo =
    await deps.bgModules.pageInteractions.getContentInfoByExternalId({
      externalId,
    });
  if (contentInfo.page?.type === "twitter") {
    return { ...contentInfo.page, unsaved: false };
  }
  const id = await mapSharedContentIdDeterministic({
    type: "twitter",
    externalId,
  });
  const now = Date.now();
  return {
    id,
    external_id: externalId,
    type: "twitter",
    url: params.tweetUrl,
    author_name: DEFAULT_TWEET_AUTHOR,
    author_handle: DEFAULT_TWEET_AUTHOR_HANDLE,
    text: extractArticleText(params.article),
    media: [{ type: "video" }],
    tag_ids: [],
    created_at: now,
    updated_at: now,
    unsaved: true,
  };
}

function extractArticleText(article: Element): string {
  return article.textContent?.replace(/\s+/g, " ").trim() || DEFAULT_TWEET_TEXT;
}
