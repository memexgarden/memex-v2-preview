import { Effect } from "effect";
import { backendLogger } from "../../core/live/backend-logger";
import { mapReadsWithConcurrencyEffect } from "~/features/core/utils/map-with-concurrency";
import type { StructuredVideoSummary } from "@app/common/features/page-interactions/types";
import type { TwitterVideoTranscriptGroup } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import { createOpenRouterChatModelConfig } from "~/features/core/utils/open-router-model-config";
import type {
  OpenRouterBillingContext,
  OpenRouterServiceInterface,
} from "~/features/open-router/types";
import { chat } from "./bot-effects";
import type { LogTiming } from "./twitter-bot-summary-reply-helpers";
import {
  parseCandidateDocument,
  parseStructuredSummaryDocument,
  type StructuredVideoSummaryCandidate,
} from "./summary-response-parsing";
import {
  SUMMARY_EXTRACTION_BLOCK_MAX_DURATION_SECONDS,
  SUMMARY_EXTRACTION_BLOCK_MIN_DURATION_SECONDS,
  buildChapterGuidedTranscriptWindows,
  buildTranscriptWindows,
  formatTranscriptWindows,
} from "./summary-transcript-windows";
import {
  SUMMARY_CONSOLIDATION_EVIDENCE_FRAGMENT_LIMIT,
  SUMMARY_FALLBACK_INTERESTING_POINT_LIMIT,
  SUMMARY_FALLBACK_PRACTICAL_POINT_LIMIT,
  buildDeterministicStructuredSummary,
  serializeCandidatesForConsolidation,
} from "./summary-candidate-ranking";

const SUMMARY_MODEL_QWEN_3_5_FLASH = "qwen/qwen3.5-flash-02-23";

export const SUMMARY_MODEL = SUMMARY_MODEL_QWEN_3_5_FLASH;

const SUMMARY_EXTRACTION_CONCURRENCY = 30;

function extractStructuredSummaryCandidates(params: {
  logTiming: LogTiming;
  groups: TwitterVideoTranscriptGroup[];
  openRouter: OpenRouterServiceInterface;
  billingContext: OpenRouterBillingContext;
  sourceTweetContext: string;
  sourceTweetText?: string | null;
  sourceLanguage: string;
}): Effect.Effect<StructuredVideoSummaryCandidate[], unknown> {
  return Effect.gen(function* () {
    const chapterGuidedWindows = buildChapterGuidedTranscriptWindows({
      groups: params.groups,
      sourceTweetText: params.sourceTweetText,
    });
    const windows =
      chapterGuidedWindows.length > 0
        ? chapterGuidedWindows
        : buildTranscriptWindows(params.groups, {
            minDuration: SUMMARY_EXTRACTION_BLOCK_MIN_DURATION_SECONDS,
            maxDuration: SUMMARY_EXTRACTION_BLOCK_MAX_DURATION_SECONDS,
          });
    if (!windows.length) {
      return [];
    }

    params.logTiming("starting structured summary candidate extraction", {
      windowCount: windows.length,
      concurrency: SUMMARY_EXTRACTION_CONCURRENCY,
      sourceLanguage: params.sourceLanguage,
    });
    const extractionStartedAt = Date.now();
    const candidateBatches = yield* mapReadsWithConcurrencyEffect({
      items: windows,
      concurrency: SUMMARY_EXTRACTION_CONCURRENCY,
      mapper: (window, windowIndex) =>
        Effect.gen(function* () {
          const windowStartedAt = Date.now();
          const transcriptWindowPrompt = formatTranscriptWindows([window]);
          params.logTiming("starting structured summary candidate window", {
            windowIndex: windowIndex + 1,
            windowCount: windows.length,
            promptCharacters: transcriptWindowPrompt.length,
          });
          const candidates = yield* chat(
            params.openRouter,
            {
              model: createOpenRouterChatModelConfig(SUMMARY_MODEL),
              reasoning: false,
              messages: [
                {
                  role: "system",
                  content: `Extract candidate ideas from a tweet video transcript for a high-signal Twitter reply summary.

Return ONLY a valid JSON document with exactly this top-level key:
- "candidates": array

Each candidate must have exactly these keys:
- "text": synthesized point, not a transcript quote
- "signal_tags": array using only "spicy", "novel", "hidden_knowledge", "insider", "backstory", "gossip", "practical", "metric", "example", "announcement", "context"
- "sources": array of transcript seconds supporting the point
- "evidence_fragments": array of short quote snippets, each with "text" and "sources"
- "interestingness_reason": short explanation of why this point matters

Rules:
- Extract every transcript-supported substantive candidate: spicy claims, novel ideas, hidden knowledge, insider takes, interesting backstories or gossip, practical tactics, concrete examples, metrics, decisions, announcements, caveats, tradeoffs, and useful context.
- If the transcript window includes a Topic guide, use that guide as the local topic boundary and keep candidates focused on that topic.
- Err on the side of inclusion for distinct substantive points. Do not filter out useful ideas just because they are less dramatic than the strongest points.
- Prefer non-obvious or useful substance over generic recap, but keep concrete recap points when they explain what happened or make the takeaway understandable.
- Exclude sponsorships, ad reads, affiliate offers, discount codes, and sponsor product information.
- Every candidate must include at least one source second.
- Every evidence fragment must include at least one source second.
- Evidence fragments should be short quote snippets, not long transcript copies.
- Do not invent facts not supported by the transcript.
- Keep the output in ${params.sourceLanguage}.`,
                },
                {
                  role: "user",
                  content: [
                    params.sourceTweetContext,
                    `Transcript window ${windowIndex + 1} of ${windows.length}:`,
                    transcriptWindowPrompt,
                  ].join("\n\n"),
                },
              ],
              billingContext: params.billingContext,
            },
            (content) => {
              const parsed = parseCandidateDocument(content);
              if (!parsed) {
                throw new Error(
                  "Failed to parse structured summary candidates",
                );
              }
              return parsed;
            },
          );
          params.logTiming("completed structured summary candidate window", {
            windowIndex: windowIndex + 1,
            windowCount: windows.length,
            elapsedMs: Date.now() - windowStartedAt,
            candidateCount: candidates.length,
          });
          return candidates;
        }),
    });

    const candidates = candidateBatches.flat();
    params.logTiming("completed structured summary candidate extraction", {
      elapsedMs: Date.now() - extractionStartedAt,
      windowCount: windows.length,
      candidateCount: candidates.length,
    });

    return candidates;
  });
}

function consolidateStructuredSummary(params: {
  logTiming: LogTiming;
  candidates: StructuredVideoSummaryCandidate[];
  openRouter: OpenRouterServiceInterface;
  billingContext: OpenRouterBillingContext;
  sourceTweetContext: string;
  sourceLanguage: string;
}): Effect.Effect<StructuredVideoSummary, unknown> {
  return Effect.gen(function* () {
    if (!params.candidates.length) {
      return yield* Effect.fail(
        new Error("No structured summary candidates extracted"),
      );
    }

    const startedAt = Date.now();
    params.logTiming("starting structured summary consolidation", {
      candidateCount: params.candidates.length,
      payloadCharacters: serializeCandidatesForConsolidation(params.candidates)
        .length,
      sourceLanguage: params.sourceLanguage,
    });
    const summary = yield* chat(
      params.openRouter,
      {
        model: createOpenRouterChatModelConfig(SUMMARY_MODEL),
        reasoning: false,
        messages: [
          {
            role: "system",
            content: `Consolidate extracted video transcript ideas into persisted structured summary data.

Return ONLY a valid JSON document with exactly these keys:
- "version": 1
- "generated_at": number
- "source_language": string
- "overview": string
- "interesting_points": array
- "practical_takeaways": array
- "supporting_context": array

Each point must have exactly these keys:
- "text": synthesized point
- "signal_tags": array using only "spicy", "novel", "hidden_knowledge", "insider", "backstory", "gossip", "practical", "metric", "example", "announcement", "context"
- "sources": array of transcript seconds
- "evidence_fragments": array of short quote snippets, each with "text" and "sources"

Rules:
- The overview must be a real 3-6 sentence prose summary when the content supports it.
- Rank for salience: non-obvious, sharp, insider, juicy backstory or gossip, concrete, memorable, and practically useful points first.
- Chronology is secondary.
- Preserve more distinct substance rather than over-compressing. Merge only true duplicates and remove only generic filler that adds no searchable or reader-useful information.
- Keep at most ${SUMMARY_FALLBACK_INTERESTING_POINT_LIMIT} interesting_points and ${SUMMARY_FALLBACK_PRACTICAL_POINT_LIMIT} practical_takeaways.
- Put useful framing, caveats, tradeoffs, background, and lower-salience but still substantive facts in supporting_context instead of dropping them.
- Keep at most ${SUMMARY_CONSOLIDATION_EVIDENCE_FRAGMENT_LIMIT} evidence fragment per point.
- interesting_points must contain spicy, novel, hidden_knowledge, insider, backstory, or gossip points when present.
- practical_takeaways must contain concrete advice, steps, tools, examples, decisions, implementation guidance, or reusable lessons. Include more practical_takeaways when the transcript supports them; do not leave this sparse just because some takeaways also have interesting signals.
- supporting_context should contain only useful framing that helps interpret the main points or preserves important transcript-supported detail that would otherwise be lost.
- If a point is both interesting and practical, it may appear in practical_takeaways when its actionable lesson is useful; do not exclude it only because it also qualifies as interesting.
- Exclude sponsorships, ad reads, affiliate offers, discount codes, and sponsor product information.
- Every point must include at least one source second and at least one timestamped evidence fragment.
- Do not render markdown.
- Keep the output in ${params.sourceLanguage}.`,
          },
          {
            role: "user",
            content: [
              params.sourceTweetContext,
              "Extracted candidates:",
              serializeCandidatesForConsolidation(params.candidates),
            ].join("\n\n"),
          },
        ],
        billingContext: params.billingContext,
      },
      (content) => {
        const parsed = parseStructuredSummaryDocument({
          content,
          sourceLanguage: params.sourceLanguage,
        });
        if (!parsed) {
          throw new Error("Failed to parse structured video summary");
        }
        return parsed;
      },
    );

    params.logTiming("completed structured summary consolidation", {
      elapsedMs: Date.now() - startedAt,
      candidateCount: params.candidates.length,
    });

    return summary;
  });
}

function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error && error.message.toLowerCase().includes("timed out")
  );
}

export function generateStructuredVideoSummary(params: {
  logTiming: LogTiming;
  groups: TwitterVideoTranscriptGroup[];
  openRouter: OpenRouterServiceInterface;
  billingContext: OpenRouterBillingContext;
  sourceTweetContext: string;
  sourceTweetText?: string | null;
  sourceLanguage: string;
}): Effect.Effect<StructuredVideoSummary, unknown> {
  return Effect.gen(function* () {
    const startedAt = Date.now();
    params.logTiming("starting structured video summary generation", {
      groupCount: params.groups.length,
      segmentCount: params.groups.reduce(
        (count, group) => count + group.segments.length,
        0,
      ),
      sourceLanguage: params.sourceLanguage,
    });
    const candidates = yield* extractStructuredSummaryCandidates(params);
    let attempt = 0;

    return yield* consolidateStructuredSummary({ ...params, candidates }).pipe(
      Effect.tap(() =>
        Effect.sync(() =>
          params.logTiming("completed structured video summary generation", {
            elapsedMs: Date.now() - startedAt,
            candidateCount: candidates.length,
          }),
        ),
      ),
      Effect.tapError((error) =>
        Effect.sync(() => {
          attempt += 1;
          backendLogger.warn("Structured video summary consolidation failed", {
            attempt,
            candidateCount: candidates.length,
            payloadCharacters:
              serializeCandidatesForConsolidation(candidates).length,
            error,
          });
        }),
      ),
      Effect.retry({ times: 1, while: (error) => !isTimeoutError(error) }),
      Effect.catch((error) =>
        Effect.sync(() => {
          backendLogger.warn(
            "Falling back to deterministic structured video summary after consolidation failures",
            {
              candidateCount: candidates.length,
              payloadCharacters:
                serializeCandidatesForConsolidation(candidates).length,
              error,
            },
          );
          return buildDeterministicStructuredSummary({
            candidates,
            sourceLanguage: params.sourceLanguage,
          });
        }),
      ),
    );
  });
}
