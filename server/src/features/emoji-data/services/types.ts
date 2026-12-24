import type { Effect } from "effect";

export interface EmojiDataServiceInterface {
  fetchEmojiData(params: {
    locale: string;
    fileName: string;
    method: "GET" | "HEAD";
    ifNoneMatch: string | null;
    ifModifiedSince: string | null;
  }): Effect.Effect<Response, unknown>;
}
