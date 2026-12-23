import { type RedditContentEntity } from "./save-content-entity-shared";

import { isNonEmptyString } from "~/features/core/utils/is-non-empty-string";

export function hasRedditCoreMetadata(
  entity: Partial<RedditContentEntity>,
): boolean {
  return (
    isNonEmptyString(entity.author_name) &&
    isNonEmptyString(entity.author_handle) &&
    isNonEmptyString(entity.permalink)
  );
}
