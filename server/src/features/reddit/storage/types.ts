export interface RedditStorageInterface {
  getRedditContentEntity(
    entityId: string,
  ): Promise<RedditContentEntityRow | null>;
  getSubredditContentEntity(
    entityId: string,
  ): Promise<SubredditContentEntityRow | null>;
  hasMediaAsset(assetPath: string): Promise<boolean>;
  uploadMediaAsset(params: {
    assetPath: string;
    bytes: Uint8Array;
    contentType: string;
  }): Promise<void>;
}

export interface RedditContentEntityRow {
  id: string;
  type: string;
  metadata: unknown;
  user_id: string | null;
}

export interface SubredditContentEntityRow {
  id: string;
  type: string;
  metadata: unknown;
}
