import type { Effect } from "effect";
import type { BackendSentryServiceInterface } from "~/features/error-handling/types";
import type { OpenRouterServiceInterface } from "~/features/open-router/types";
import type { TranslateRepliesInput } from "../logic/types";

export type LogTiming = (
  message: string,
  details: Record<string, unknown>,
) => void;
export type SummaryReplyDeps = {
  openRouter: OpenRouterServiceInterface;
  backendSentry: Pick<BackendSentryServiceInterface, "captureException">;
  logTiming: LogTiming;
  translateReplies(
    input: TranslateRepliesInput,
  ): Effect.Effect<string[], unknown>;
};
