import type { TweetContentEntity } from "@app/common/features/page-interactions/types";
import { extractTwitterYoutubeMediaEntries } from "@app/common/features/core/utils/social-media/twitter-media";

export function hasReadyYoutubeMediaReference(
  media: TweetContentEntity["media"],
): boolean {
  return extractTwitterYoutubeMediaEntries(media).some(
    (entry) =>
      typeof entry.asset_id === "string" && entry.asset_id.trim().length > 0,
  );
}
