import { Logic } from "@app/common/features/core/logic/logic";
import { backendLogger } from "../../core/live/backend-logger";
import { normalizeStructuredVideoSummary } from "@app/common/features/page-interactions/utils/video-summary-data";
import type { TwitterVideoTranscriptGroup } from "@app/common/features/twitter/utils/video-transcripts";
import { createOpenRouterChatModelConfig } from "~/features/core/utils/open-router-model-config";
import type {
  OpenRouterBillingContext,
  OpenRouterServiceInterface,
} from "~/features/open-router/types";
import type { BuildSummaryRepliesResult, SummaryReplyInput } from "./types";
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
export const SUMMARY_MODEL_GPT_5_4_NANO = "openai/gpt-5.4-nano";
const SUMMARY_HEADER =
  "Summary by Memex, the bookmarking tool for humans and agents:";
const SUMMARY_PARSE_FAILURE_TEXT = "I couldn't format that summary right now.";

async function buildLegacySummaryReplies(params: {
  translateReplies: SummaryReplyDeps["translateReplies"];
  groups: TwitterVideoTranscriptGroup[];
  openRouter: OpenRouterServiceInterface;
  billingContext: OpenRouterBillingContext;
  footer: string;
  maxLength: number;
  summaryHeader: string;
  sourceTweetContext: string;
  outputLanguage: string;
  sourceLanguage: string;
}): Promise<string[]> {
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

  let summaryText = (
    await params.openRouter.chat({
      model: createOpenRouterChatModelConfig(SUMMARY_MODEL),
      reasoning: false,
      messages: summaryMessages,
      billingContext: params.billingContext,
    })
  ).content.trim();
  if (!parseSummaryDocument(summaryText)) {
    summaryText = (
      await params.openRouter.chat({
        model: createOpenRouterChatModelConfig(SUMMARY_MODEL),
        reasoning: false,
        messages: summaryMessages,
        billingContext: params.billingContext,
      })
    ).content.trim();
  }

  const parsedSummaryDocument = parseSummaryDocument(summaryText);
  const renderedSummary = parsedSummaryDocument
    ? renderLegacySummaryDocument(parsedSummaryDocument)
    : SUMMARY_PARSE_FAILURE_TEXT;
  const replies = buildRenderedReplies({
    renderedSummary,
    footer: params.footer,
    maxLength: params.maxLength,
    summaryHeader: params.summaryHeader,
  });

  return params.translateReplies({
    replies,
    outputLanguage: params.outputLanguage,
    sourceLanguage: params.sourceLanguage,
    billingContext: params.billingContext,
  });
}

async function buildSummaryReplies(
  params: SummaryReplyInput & SummaryReplyDeps,
): Promise<BuildSummaryRepliesResult> {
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

  let summaryData = params.existingSummaryData
    ? normalizeStructuredVideoSummary(
        params.existingSummaryData,
        sourceLanguage,
      )
    : null;
  let generatedSummaryData = false;

  if (!summaryData) {
    try {
      summaryData = await generateStructuredVideoSummary({
        logTiming: params.logTiming,
        groups: params.groups,
        openRouter: params.openRouter,
        sourceTweetContext,
        sourceTweetText: params.sourceTweetText,
        sourceLanguage,
        billingContext: params.billingContext,
      });
      generatedSummaryData = true;
    } catch {
      const replies = await buildLegacySummaryReplies({
        translateReplies: params.translateReplies,
        groups: params.groups,
        openRouter: params.openRouter,
        footer: params.footer,
        maxLength,
        summaryHeader,
        sourceTweetContext,
        outputLanguage,
        sourceLanguage,
        billingContext: params.billingContext,
      });

      return {
        replies,
        generatedSummaryData: false,
      };
    }
  }

  const replies = buildRenderedReplies({
    renderedSummary: renderStructuredSummaryDocument(summaryData),
    footer: params.footer,
    maxLength,
    summaryHeader,
  });
  const translatedReplies = await params.translateReplies({
    replies,
    outputLanguage,
    sourceLanguage: summaryData.source_language,
    billingContext: params.billingContext,
  });

  return {
    replies: translatedReplies,
    summaryData,
    generatedSummaryData,
  };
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

  execute(params: SummaryReplyInput): Promise<BuildSummaryRepliesResult> {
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
