import {
  extractPrimaryYoutubeVideoEntry,
  type YoutubeVideoLikeContentEntity,
} from "./save-content-entity-shared";

import { isNonEmptyString } from "~/features/core/utils/is-non-empty-string";

export function needsYoutubeMetadataRefresh(
  entity: Partial<YoutubeVideoLikeContentEntity>,
): boolean {
  const primaryVideo = extractPrimaryYoutubeVideoEntry(entity);

  return (
    !isNonEmptyString(entity.channel_id) ||
    !isNonEmptyString(entity.channel_title) ||
    !isNonEmptyString(primaryVideo?.thumbnail?.original_url)
  );
}
