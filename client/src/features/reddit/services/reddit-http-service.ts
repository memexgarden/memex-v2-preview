import type { RedditContentEntity } from "@app/common/features/page-interactions/types";
import {
  extractRedditEntityFromResponse,
  type RedditResponse,
} from "@app/common/features/reddit/utils/reddit-extraction";

import type { RedditHttpServiceInterface } from "../types";

const REDDIT_ORIGIN = "https://www.reddit.com";

export class RedditHttpService implements RedditHttpServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  getPostData(postId: string): Promise<RedditContentEntity> {
    return this.fetchRedditJson(
      `${REDDIT_ORIGIN}/comments/${postId}.json?sr_detail=1`,
    );
  }

  getPostDataByPermalink(permalink: string): Promise<RedditContentEntity> {
    const parsedPermalink = new URL(permalink, REDDIT_ORIGIN);
    const pathname = parsedPermalink.pathname.endsWith("/")
      ? parsedPermalink.pathname.slice(0, -1)
      : parsedPermalink.pathname;
    return this.fetchRedditJson(`${REDDIT_ORIGIN}${pathname}.json?sr_detail=1`);
  }

  private async fetchRedditJson(url: string): Promise<RedditContentEntity> {
    const response = await this.deps.fetch(url);
    if (!response.ok) {
      throw new Error(
        `Failed to fetch reddit post data: ${response.statusText}`,
      );
    }
    const data = (await response.json()) as RedditResponse[];
    return extractRedditEntityFromResponse(data) as RedditContentEntity;
  }
}
