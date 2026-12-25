import type { Effect } from "effect";
import type { RedditContentEntity } from "@app/common/features/page-interactions/types";

export interface RedditHttpServiceInterface {
  getPostDataByPermalink(
    permalink: string,
  ): Effect.Effect<RedditContentEntity, unknown>;
}
