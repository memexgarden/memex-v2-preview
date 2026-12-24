import { Effect } from "effect";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { TwitterBotBackendDeps } from "../types";
import type { TwitterBotBackgroundTaskServiceInterface } from "../services/types";
import { catchFailure } from "./bot-effects";

/** The runtime owns this work, so it does not stop with the request. */
export function schedulePostReplyFinalization(
  work: Effect.Effect<void, unknown>,
  context: {
    tweetId: string;
    mentionId: string;
    backendSentry: TwitterBotBackendDeps["services"]["backendSentry"];
    backgroundTask: TwitterBotBackgroundTaskServiceInterface;
  },
): void {
  context.backgroundTask.waitUntil(
    runBoundaryEffect(
      work.pipe(
        catchFailure((error) =>
          Effect.sync(() => {
            context.backendSentry.captureException(error, {
              context: "twitter-bot:post-reply-finalization",
              extras: {
                tweetId: context.tweetId,
                mentionId: context.mentionId,
              },
            });
          }),
        ),
      ),
    ),
  );
}
