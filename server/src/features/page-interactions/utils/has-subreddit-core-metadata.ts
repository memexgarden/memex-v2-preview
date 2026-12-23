import { type SubredditContentEntity } from "./save-content-entity-shared";

import { isNonEmptyString } from "~/features/core/utils/is-non-empty-string";

export function hasSubredditCoreMetadata(
  entity: Partial<SubredditContentEntity>,
): boolean {
  return (
    isNonEmptyString(entity.subreddit_id) &&
    isNonEmptyString(entity.subreddit_name)
  );
}
