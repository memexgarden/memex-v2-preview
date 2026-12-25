import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type {
  MediaEntry,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import {
  normalizeLocalizedSummaryMap,
  normalizeLocalizedTranscriptMap,
  selectPreferredLocalizedValue,
  selectPreferredLocalizedTranscriptValue,
} from "@app/common/features/core/utils/content/localized-metadata";
import { formatTranscriptForSummary } from "../../core/utils/transcript-summary-references";
import type {
  VideoMediaSummaryEnrichmentResult,
  VideoSummaryOperations,
} from "../types";
import { isTranscriptBodyRef } from "@app/common/features/content-bodies/types";

type VideoSummaryCarrier = Extract<MediaEntry, { type: "video" }>;

function hasTranscriptWithoutSummary(
  entry: VideoSummaryCarrier,
  requestedLanguage: string = "en",
): boolean {
  const transcript = selectPreferredLocalizedTranscriptValue(
    normalizeLocalizedTranscriptMap(entry.transcript, {
      defaultLanguage: requestedLanguage,
    }),
    requestedLanguage,
  );
  // A transcript in object storage is only loaded to write its summary.
  if (!transcript && !isTranscriptBodyRef(entry.transcript_ref)) {
    return false;
  }

  const summary = selectPreferredLocalizedValue(
    normalizeLocalizedSummaryMap(entry.summary, {
      defaultLanguage: requestedLanguage,
    }),
    requestedLanguage,
  );

  return !(summary?.value.trim().length ?? 0);
}

export function hasMissingVideoMediaSummaries<TMedia extends { type: string }>(
  media: TMedia[],
  requestedLanguage: string = "en",
): boolean {
  return media.some(
    (entry) =>
      entry.type === "video" &&
      hasTranscriptWithoutSummary(
        entry as TMedia & VideoSummaryCarrier,
        requestedLanguage,
      ),
  );
}

type VideoSummaryParams<TMedia extends { type: string }> = Omit<
  Parameters<VideoSummaryOperations["enrichVideoMediaSummaries"]>[0],
  "media" | "signal"
> & { media: TMedia[] };

function summarizeVideo<TMedia extends { type: string }>(
  params: VideoSummaryParams<TMedia>,
  entry: TMedia,
  mediaIndex: number,
): Effect.Effect<{ entry: TMedia; updated: boolean }, unknown> {
  const unchanged = { entry, updated: false };
  return Effect.gen(function* () {
    if (entry.type !== "video") return unchanged;

    const videoEntry = entry as TMedia & VideoSummaryCarrier;
    const summaryMap = normalizeLocalizedSummaryMap(videoEntry.summary, {
      defaultLanguage: "en",
    });
    const existingSummary = selectPreferredLocalizedValue(summaryMap, "en");
    if (existingSummary?.value.trim().length) return unchanged;

    const storedTranscript =
      videoEntry.transcript == null &&
      isTranscriptBodyRef(videoEntry.transcript_ref)
        ? (yield* attempt(() =>
            params.contentBodies.hydrateBodies(
              { media: [videoEntry] },
              { transcripts: true },
            ),
          )).media[0].transcript
        : videoEntry.transcript;
    const transcript = selectPreferredLocalizedTranscriptValue(
      normalizeLocalizedTranscriptMap(storedTranscript, {
        defaultLanguage: "en",
      }),
      "en",
    );
    if (!transcript) return unchanged;

    const transcriptText = formatTranscriptForSummary(transcript.value);
    if (!transcriptText.length) return unchanged;

    const summary = yield* attempt((signal) =>
      params.contentSummaryWorkflow.summarizeForIndexing({
        text: transcriptText,
        signal,
        userId: params.userId,
        preserveTranscriptReferences: true,
        onError: (error) =>
          params.onError?.(error, {
            mediaIndex,
            language: transcript.language,
          }),
      }),
    );
    const normalizedSummary = summary?.trim() ?? "";
    if (!normalizedSummary.length) return unchanged;

    return {
      entry: {
        ...videoEntry,
        summary: {
          ...summaryMap,
          [transcript.language]: normalizedSummary,
        } satisfies VideoMediaEntry["summary"],
      },
      updated: true,
    };
  });
}

/** Summarizes all videos at the same time. A stop ends the open requests. */
export function enrichVideoMediaSummariesEffect<
  TMedia extends { type: string },
>(
  params: VideoSummaryParams<TMedia>,
): Effect.Effect<VideoMediaSummaryEnrichmentResult<TMedia>, unknown> {
  return Effect.forEach(
    params.media,
    (entry, mediaIndex) => summarizeVideo(params, entry, mediaIndex),
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map((results) => {
      const media = results.map(({ entry }) => entry);
      return {
        media,
        updated: results.some(({ updated }) => updated),
        missingSummaries: hasMissingVideoMediaSummaries(media),
      };
    }),
  );
}
