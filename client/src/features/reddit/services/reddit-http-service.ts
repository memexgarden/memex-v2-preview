import { Effect } from "effect";
import type { RedditContentEntity } from "@app/common/features/page-interactions/types";
import {
  extractRedditEntityFromResponse,
  type RedditResponse,
} from "@app/common/features/reddit/utils/reddit-extraction";

import type { RedditHttpServiceInterface } from "../types";

const REDDIT_ORIGIN = "https://www.reddit.com";

export class RedditHttpService implements RedditHttpServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  getPostDataByPermalink(
    permalink: string,
  ): Effect.Effect<RedditContentEntity, unknown> {
    return Effect.tryPromise({
      try: async (signal) => {
        const pathname = new URL(permalink, REDDIT_ORIGIN).pathname.replace(
          /\/$/,
          "",
        );
        const response = await this.deps.fetch(
          `${REDDIT_ORIGIN}${pathname}.json?sr_detail=1`,
          { signal },
        );
        if (!response.ok) {
          throw new Error(
            `Failed to fetch reddit post data: ${response.statusText}`,
          );
        }
        const data = (await response.json()) as RedditResponse[];
        return extractRedditEntityFromResponse(data) as RedditContentEntity;
      },
      catch: (error) => error,
    });
  }
}
