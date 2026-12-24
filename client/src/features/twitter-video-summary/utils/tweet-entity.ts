import { Effect } from "effect";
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

export function resolveTweetEntityEffect(
  deps: TweetEntityDeps,
  params: {
    article: Element;
    tweetUrl: string;
  },
): Effect.Effect<TweetContentEntity & { unsaved: boolean }, unknown> {
  return Effect.gen(function* () {
    const externalId = getContentIdForUrl(params.tweetUrl);
    const contentInfo = yield* Effect.tryPromise({
      try: () =>
        deps.bgModules.pageInteractions.getContentInfoByExternalId({
          externalId,
        }),
      catch: (error) => error,
    });
    if (contentInfo.page?.type === "twitter") {
      return { ...contentInfo.page, unsaved: false };
    }
    const id = yield* Effect.tryPromise({
      try: () =>
        mapSharedContentIdDeterministic({ type: "twitter", externalId }),
      catch: (error) => error,
    });
    const now = Date.now();
    return {
      id,
      external_id: externalId,
      type: "twitter" as const,
      url: params.tweetUrl,
      author_name: DEFAULT_TWEET_AUTHOR,
      author_handle: DEFAULT_TWEET_AUTHOR_HANDLE,
      text: extractArticleText(params.article),
      media: [{ type: "video" as const }],
      tag_ids: [],
      created_at: now,
      updated_at: now,
      unsaved: true,
    };
  });
}

function extractArticleText(article: Element): string {
  return article.textContent?.replace(/\s+/g, " ").trim() || DEFAULT_TWEET_TEXT;
}
