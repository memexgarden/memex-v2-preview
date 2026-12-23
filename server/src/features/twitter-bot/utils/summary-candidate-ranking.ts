import type { StructuredVideoSummary } from "@app/common/features/page-interactions/types";
import type { StructuredVideoSummaryCandidate } from "./summary-response-parsing";

export const SUMMARY_CONSOLIDATION_EVIDENCE_FRAGMENT_LIMIT = 1;
export const SUMMARY_FALLBACK_INTERESTING_POINT_LIMIT = 12;
export const SUMMARY_FALLBACK_PRACTICAL_POINT_LIMIT = 8;
const SUMMARY_FALLBACK_SUPPORTING_CONTEXT_LIMIT = 6;

function getCandidateSortTimestamp(
  candidate: StructuredVideoSummaryCandidate,
): number {
  return candidate.sources[0] ?? Number.MAX_SAFE_INTEGER;
}

export function serializeCandidatesForConsolidation(
  candidates: StructuredVideoSummaryCandidate[],
): string {
  return JSON.stringify(
    candidates.map((candidate) => ({
      text: candidate.text,
      signal_tags: candidate.signal_tags,
      sources: candidate.sources,
      evidence_fragments: candidate.evidence_fragments.slice(
        0,
        SUMMARY_CONSOLIDATION_EVIDENCE_FRAGMENT_LIMIT,
      ),
    })),
  );
}

function getCandidateFallbackScore(
  candidate: StructuredVideoSummaryCandidate,
): number {
  const signalScore = candidate.signal_tags.reduce((score, tag) => {
    switch (tag) {
      case "spicy":
      case "novel":
      case "hidden_knowledge":
      case "insider":
      case "backstory":
      case "gossip":
        return score + 4;
      case "practical":
      case "metric":
      case "example":
      case "announcement":
        return score + 3;
      case "context":
        return score + 1;
      default:
        return score;
    }
  }, 0);

  return (
    signalScore +
    Math.min(candidate.evidence_fragments.length, 3) +
    Math.min(candidate.sources.length, 3)
  );
}

function selectFallbackSummaryCandidates(
  candidates: StructuredVideoSummaryCandidate[],
  limit = SUMMARY_FALLBACK_INTERESTING_POINT_LIMIT +
    SUMMARY_FALLBACK_PRACTICAL_POINT_LIMIT,
): StructuredVideoSummaryCandidate[] {
  return [...candidates]
    .sort((first, second) => {
      const scoreDifference =
        getCandidateFallbackScore(second) - getCandidateFallbackScore(first);
      if (scoreDifference !== 0) {
        return scoreDifference;
      }

      return (
        getCandidateSortTimestamp(first) - getCandidateSortTimestamp(second)
      );
    })
    .slice(0, limit)
    .sort(
      (first, second) =>
        getCandidateSortTimestamp(first) - getCandidateSortTimestamp(second),
    );
}

function hasInterestingSignal(
  candidate: StructuredVideoSummaryCandidate,
): boolean {
  return candidate.signal_tags.some((tag) =>
    [
      "spicy",
      "novel",
      "hidden_knowledge",
      "insider",
      "backstory",
      "gossip",
    ].includes(tag),
  );
}

function hasPracticalSignal(
  candidate: StructuredVideoSummaryCandidate,
): boolean {
  return candidate.signal_tags.includes("practical");
}

function stripTrailingSentencePunctuation(value: string): string {
  return value.replace(/[.!?]+$/g, "").trim();
}

function buildDeterministicStructuredSummaryOverview(
  candidates: StructuredVideoSummaryCandidate[],
): string {
  const topCandidates = selectFallbackSummaryCandidates(candidates, 3);
  const pointTexts = topCandidates
    .map((candidate) => stripTrailingSentencePunctuation(candidate.text))
    .filter((text) => text.length > 0);

  if (!pointTexts.length) {
    return "The video surfaces several high-signal ideas grounded in the transcript. The most important points are organized below with timestamps so the source moments are easy to inspect.";
  }

  return [
    "The video surfaces several high-signal ideas from the transcript.",
    `The strongest themes are: ${pointTexts.join("; ")}.`,
    "The most important points are organized below with timestamps so the source moments are easy to inspect.",
  ].join(" ");
}

export function buildDeterministicStructuredSummary(params: {
  candidates: StructuredVideoSummaryCandidate[];
  sourceLanguage: string;
}): StructuredVideoSummary {
  const rankedCandidates = selectFallbackSummaryCandidates(
    params.candidates,
    SUMMARY_FALLBACK_INTERESTING_POINT_LIMIT +
      SUMMARY_FALLBACK_PRACTICAL_POINT_LIMIT,
  );
  const interestingPoints = rankedCandidates
    .filter(hasInterestingSignal)
    .slice(0, SUMMARY_FALLBACK_INTERESTING_POINT_LIMIT);
  const practicalTakeaways = rankedCandidates
    .filter(hasPracticalSignal)
    .slice(0, SUMMARY_FALLBACK_PRACTICAL_POINT_LIMIT);
  const supportingContext = rankedCandidates
    .filter(
      (candidate) =>
        !interestingPoints.includes(candidate) &&
        !practicalTakeaways.includes(candidate),
    )
    .slice(0, SUMMARY_FALLBACK_SUPPORTING_CONTEXT_LIMIT);

  return {
    version: 1,
    generated_at: Date.now(),
    source_language: params.sourceLanguage,
    overview: buildDeterministicStructuredSummaryOverview(rankedCandidates),
    interesting_points:
      interestingPoints.length > 0
        ? interestingPoints
        : rankedCandidates.slice(0, SUMMARY_FALLBACK_INTERESTING_POINT_LIMIT),
    practical_takeaways: practicalTakeaways,
    supporting_context: supportingContext,
  };
}
