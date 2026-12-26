import { Effect } from "effect";
import type {
  FetchTweetInput,
  FetchTweetOutput,
} from "@app/common/features/twitter/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export function fetchTweet(
  payload: FetchTweetInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<FetchTweetOutput, unknown> {
  const { tweetId } = payload;
  if (!tweetId) {
    return Effect.fail(new Error("tweetId is required"));
  }

  return deps.twitterWorkflow.fetchTweet(tweetId, deps.userId);
}

export const fetchTweetOptions: FunctionHandlerOptions = { requiresAuth: true };
