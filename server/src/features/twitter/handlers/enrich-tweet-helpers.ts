import type { TweetContentEntity } from "@app/common/features/page-interactions/types";

export function toTwitterMetadata(
  metadata: unknown,
): Partial<TweetContentEntity> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Partial<TweetContentEntity>;
}
