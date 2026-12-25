import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { formatTranscriptForSummary } from "../../core/utils/transcript-summary-references";
import { reportYoutubeEnrichmentIssue } from "../utils/enrichment-error-reporting";
import type { SummarizeYoutubeTranscriptInput } from "../types";

type YoutubeTranscriptSummaryDeps = Pick<
  FunctionHandlerDeps,
  "services" | "contentSummaryWorkflow"
>;

export class YoutubeTranscriptSummaryLogic extends Logic<
  YoutubeTranscriptSummaryDeps,
  Record<string, never>
> {
  constructor(deps: YoutubeTranscriptSummaryDeps) {
    super({ deps, initialState: {} });
  }

  /** A stop ends the request for the summary. */
  summarizeTranscript(
    input: Omit<SummarizeYoutubeTranscriptInput, "signal">,
  ): Effect.Effect<{ success: boolean; summary?: string }, unknown> {
    const { services, contentSummaryWorkflow } = this.deps;
    const { transcript, description } = input;

    const fullText = [
      description?.trim() ? `Video description: ${description.trim()}` : null,
      transcript.length > 0
        ? `Transcript:\n${formatTranscriptForSummary(transcript)}`
        : null,
    ]
      .filter((value): value is string => value != null)
      .join("\n\n");

    return attempt((signal) =>
      contentSummaryWorkflow.summarizeForIndexing({
        text: fullText,
        signal,
        userId: input.userId,
        preserveTranscriptReferences:
          transcript.length > 0 ? "required" : false,
        onError: async (error) => {
          reportYoutubeEnrichmentIssue({
            backendSentry: services.backendSentry,
            error,
            stage: "generate-summary",
            entityId: input.entityId,
            youtubeId: input.youtubeId,
            userId: input.userId,
          });
          await input.onSummaryError?.(error);
        },
      }),
    ).pipe(Effect.map((summary) => ({ success: true, summary })));
  }
}
