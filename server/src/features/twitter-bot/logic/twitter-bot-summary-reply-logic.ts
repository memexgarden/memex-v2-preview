import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { backendLogger } from "../../core/live/backend-logger";
import { normalizeStructuredVideoSummary } from "@app/common/features/core/utils/content/video-summary-data";
import type { TwitterVideoTranscriptGroup } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import { createOpenRouterChatModelConfig } from "~/features/core/utils/open-router-model-config";
import type {
  OpenRouterBillingContext,
  OpenRouterServiceInterface,
} from "~/features/open-router/types";
import type {
  BuildSummaryRepliesResult,
  SummaryReplyInput,
  TranslateRepliesInput,
} from "./types";
import { chat } from "../utils/bot-effects";
import type { SummaryReplyDeps } from "../utils/twitter-bot-summary-reply-helpers";
import {
  buildLegacyTranscriptPrompt,
  buildSourceTweetContext,
  normalizeLanguage,
  normalizeWhitespace,
} from "../utils/summary-transcript-windows";
import {
  SUMMARY_MODEL,
  generateStructuredVideoSummary,
} from "../utils/structured-summary-generation";
import { parseSummaryDocument } from "../utils/summary-response-parsing";
import {
  buildRenderedReplies,
  renderLegacySummaryDocument,
  renderStructuredSummaryDocument,
} from "../utils/summary-reply-rendering";

const DEFAULT_MAX_REPLY_LENGTH = Number.MAX_SAFE_INTEGER;
const SUMMARY_HEADER =
  "Summary by Memex, the bookmarking tool for humans and agents:";
const SUMMARY_PARSE_FAILURE_TEXT = "I couldn't format that summary right now.";

type TranslationDeps = Pick<
  SummaryReplyDeps,
  "translateReplies" | "backendSentry"
>;

function translateOrKeepReplies(
  { translateReplies, backendSentry }: TranslationDeps,
  input: TranslateRepliesInput,
): Effect.Effect<string[]> {
  return translateReplies(input).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        backendLogger.warn(
          "Posting the X bot summary without its translation",
          { outputLanguage: input.outputLanguage, error },
        );
        backendSentry.captureException(error, {
          context: "twitter-bot:translate-summary",
          extras: { language: input.outputLanguage },
        });
        return input.replies;
      }),
    ),
  );
}

function buildLegacySummaryReplies(params: {
  translation: TranslationDeps;
  groups: TwitterVideoTranscriptGroup[];
  openRouter: OpenRouterServiceInterface;
  billingContext: OpenRouterBillingContext;
  footer: string;
  maxLength: number;
  summaryHeader: string;
  sourceTweetContext: string;
  outputLanguage: string;
  sourceLanguage: string;
}): Effect.Effect<string[], unknown> {
  const summaryHeaderInstruction = `Do not repeat the heading ${JSON.stringify(
    params.summaryHeader,
  )}; it will be added separately.`;
  const summaryMessages = [
    {
      role: "system" as const,
      content: `Summarize a tweet and its attached media into a concise reply-ready summary based on the provided tweet context and transcript.

Return ONLY a valid JSON document.
- ${summaryHeaderInstruction}
- Return exactly these top-level keys:
  - "summary": string
  - "keyPoints": array
- Each entry in "keyPoints" must be an object with exactly these keys:
  - "text": string
  - "sources": array of numbers representing transcript seconds
- Every key point must include at least one source second in "sources".
- Preserve the chronological flow and include the key takeaways.
- Prefer concrete details, examples, steps, claims, decisions, timelines, tools, and outcomes over generic statements.
- Exclude sponsorships, ad reads, affiliate offers, discount codes, and sponsor product information.
- Do not include markdown, code fences, comments, or prose outside the JSON document.
- Keep the output in ${params.sourceLanguage}.`,
    },
    {
      role: "user" as const,
      content: [
        params.sourceTweetContext,
        "Transcript:",
        buildLegacyTranscriptPrompt(params.groups),
      ].join("\n\n"),
    },
  ];

  const requestSummary = chat(
    params.openRouter,
    {
      model: createOpenRouterChatModelConfig(SUMMARY_MODEL),
      reasoning: false,
      messages: summaryMessages,
      billingContext: params.billingContext,
    },
    parseSummaryDocument,
  );

  return Effect.gen(function* () {
    const summary = (yield* requestSummary) ?? (yield* requestSummary);
    const replies = buildRenderedReplies({
      renderedSummary: summary
        ? renderLegacySummaryDocument(summary)
        : SUMMARY_PARSE_FAILURE_TEXT,
      footer: params.footer,
      maxLength: params.maxLength,
      summaryHeader: params.summaryHeader,
    });

    return yield* translateOrKeepReplies(params.translation, {
      replies,
      outputLanguage: params.outputLanguage,
      sourceLanguage: params.sourceLanguage,
      billingContext: params.billingContext,
    });
  });
}

function buildSummaryReplies(
  params: SummaryReplyInput & SummaryReplyDeps,
): Effect.Effect<BuildSummaryRepliesResult, unknown> {
  const maxLength = params.maxLength ?? DEFAULT_MAX_REPLY_LENGTH;
  const trimmedSummaryHeader = params.summaryHeader?.trim();
  const summaryHeader =
    trimmedSummaryHeader != null && trimmedSummaryHeader.length > 0
      ? trimmedSummaryHeader
      : SUMMARY_HEADER;
  const sourceLanguage = normalizeLanguage(params.groups[0]?.language);
  const outputLanguage = normalizeWhitespace(
    params.outputLanguage ?? "English",
  );
  const sourceTweetContext = buildSourceTweetContext({
    groups: params.groups,
    sourceTweetAuthorName: params.sourceTweetAuthorName,
    sourceTweetText: params.sourceTweetText,
  });

  const existingSummaryData = params.existingSummaryData
    ? normalizeStructuredVideoSummary(
        params.existingSummaryData,
        sourceLanguage,
      )
    : null;

  return Effect.gen(function* () {
    const summaryData =
      existingSummaryData ??
      (yield* generateStructuredVideoSummary({
        logTiming: params.logTiming,
        groups: params.groups,
        openRouter: params.openRouter,
        sourceTweetContext,
        sourceTweetText: params.sourceTweetText,
        sourceLanguage,
        billingContext: params.billingContext,
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            backendLogger.warn(
              "Writing the short X bot summary because the structured summary failed",
              { error },
            );
            return null;
          }),
        ),
      ));

    if (!summaryData) {
      return {
        replies: yield* buildLegacySummaryReplies({
          translation: params,
          groups: params.groups,
          openRouter: params.openRouter,
          footer: params.footer,
          maxLength,
          summaryHeader,
          sourceTweetContext,
          outputLanguage,
          sourceLanguage,
          billingContext: params.billingContext,
        }),
        generatedSummaryData: false,
      };
    }

    return {
      replies: yield* translateOrKeepReplies(params, {
        replies: buildRenderedReplies({
          renderedSummary: renderStructuredSummaryDocument(summaryData),
          footer: params.footer,
          maxLength,
          summaryHeader,
        }),
        outputLanguage,
        sourceLanguage: summaryData.source_language,
        billingContext: params.billingContext,
      }),
      summaryData,
      generatedSummaryData: !existingSummaryData,
    };
  });
}

type TwitterBotSummaryReplyLogicDeps = Omit<SummaryReplyDeps, "logTiming"> & {
  logTiming: boolean;
};

export class TwitterBotSummaryReplyLogic extends Logic<
  TwitterBotSummaryReplyLogicDeps,
  Record<string, never>
> {
  constructor(deps: TwitterBotSummaryReplyLogicDeps) {
    super({ deps, initialState: {} });
  }

  execute(
    params: SummaryReplyInput,
  ): Effect.Effect<BuildSummaryRepliesResult, unknown> {
    return buildSummaryReplies({
      ...params,
      ...this.deps,
      logTiming: (message, details) => {
        if (this.deps.logTiming) {
          backendLogger.debug("[twitter-bot-summary-timing]", {
            step: message,
            ...details,
          });
        }
      },
    });
  }
}
