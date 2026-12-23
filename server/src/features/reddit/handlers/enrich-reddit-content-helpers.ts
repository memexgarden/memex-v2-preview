import type { RedditContentEntity } from "@app/common/features/page-interactions/types";

export function toRedditMetadata(
  metadata: unknown,
): Partial<RedditContentEntity> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Partial<RedditContentEntity>;
}
