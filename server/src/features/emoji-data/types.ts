import type { Effect } from "effect";

export interface EmojiDataProxyLogicInterface {
  proxy(request: Request): Effect.Effect<Response, unknown>;
}
