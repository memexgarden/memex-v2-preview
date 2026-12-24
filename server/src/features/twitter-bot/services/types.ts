import type { Effect } from "effect";

export type CreatePostParams = {
  text: string;
  inReplyToTweetId?: string;
};

export interface TwitterBotServiceInterface {
  getWebhookCrcResponseToken(crcToken: string): string | null;
  verifyWebhookSignature(
    rawBody: string,
    signatureHeader: string | null,
  ): boolean;
  createPost(params: CreatePostParams): Effect.Effect<{ id: string }, unknown>;
}

export interface TwitterBotBackgroundTaskServiceInterface {
  waitUntil(promise: Promise<unknown>): void;
}
