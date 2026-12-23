import type { RedditContentEntity } from "@app/common/features/page-interactions/types";

export interface RedditHttpServiceInterface {
  getPostData(postId: string): Promise<RedditContentEntity>;
  getPostDataByPermalink(permalink: string): Promise<RedditContentEntity>;
}
