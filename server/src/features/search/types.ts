export type SocialIdentityContentType =
  "twitterProfile" | "linkedinProfile" | "youtubeChannel";

export const SEARCH_CHUNK_STRATEGY_KEY = "canonical-chunks";
export const SEARCH_CHUNK_STRATEGY_VERSION = 1;

export type ContentEmbeddingConcurrency = number | { invalidValue: string };
