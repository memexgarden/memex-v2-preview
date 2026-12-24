import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { reportChatError } from "./ai-chat-error-report";
import type { AIChatOperationContext } from "./ai-chat-operation-context";

/** Saves the onboarding progress, also when the chat closes during it. */
export function trackSummarizeStarts(
  ctx: Pick<AIChatOperationContext, "deps">,
  urls: Iterable<string>,
): void {
  const { onboarding } = ctx.deps.bgModules;
  const track = (url: string) =>
    Effect.tryPromise({
      try: () => onboarding.trackSummarizeStart({ url }),
      catch: (error) => error,
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          reportChatError(ctx, error, {
            context: "onboarding summary progress",
            errorClass: "red",
          }),
        ),
      ),
    );
  void runBoundaryEffect(
    Effect.forEach(urls, track, { concurrency: "unbounded", discard: true }),
  );
}
