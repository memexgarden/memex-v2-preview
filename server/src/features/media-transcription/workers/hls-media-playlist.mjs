import { Effect } from "effect";
import { readFile } from "node:fs/promises";
import { parseM3u8AttributeList } from "./hls-playlist.mjs";
import { fileURLToPath } from "node:url";
import { isRetryableOperationError, runWithRetry } from "./operation-retry.mjs";
import { attempt, attemptSync, withTimeLimit } from "./worker-effects.mjs";
import { GroqUpstreamError, createStageError } from "./worker-errors.mjs";
import {
  DEFAULT_HLS_LONG_FORM_DURATION_THRESHOLD_MS,
  GROQ_BACKPRESSURE_STATUSES,
} from "./worker-config.mjs";
import { isFixtureFileUrl } from "./transcription-fixtures.mjs";
import { fetchPublicRemoteUrl } from "./remote-destination.mjs";
import { logStage } from "./stage-log.mjs";

const DEFAULT_HLS_FALLBACK_ESTIMATED_BITRATE_BITS_PER_SECOND = 128 * 1024;
const DEFAULT_HLS_TARGET_AUDIO_BITRATE_BITS_PER_SECOND = 64 * 1024;
const DEFAULT_HLS_LONG_FORM_TARGET_AUDIO_BITRATE_BITS_PER_SECOND = 32 * 1024;
const HLS_PLAYLIST_FETCH_TIMEOUT_MS = 15 * 1000;
const HLS_PLAYLIST_FETCH_MAX_ATTEMPTS = 2;

function classifyHlsSourceUrl(url) {
  if (!isLikelyHlsUrl(url)) {
    return "non-hls";
  }

  if (
    /video\.twimg\.com\/(?:amplify_video|ext_tw_video)\/.*\/pl\/mp4a\//i.test(
      url,
    )
  ) {
    return "twitter-audio-media-playlist";
  }

  if (
    /video\.twimg\.com\/(?:amplify_video|ext_tw_video)\/.*\/pl\/avc1\//i.test(
      url,
    )
  ) {
    return "twitter-video-media-playlist";
  }

  return "hls-playlist";
}

export function isLikelyHlsUrl(url) {
  return typeof url === "string" && /\.m3u8(?:$|\?)/i.test(url);
}

function parseAudioBitrate(candidateUrl, groupId) {
  const combined = `${groupId ?? ""} ${candidateUrl ?? ""}`;
  const match = combined.match(/(?:audio[-_/]|mp4a\/)(\d{4,6})/i);
  if (!match) {
    return Number.POSITIVE_INFINITY;
  }

  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : Number.POSITIVE_INFINITY;
}

function normalizeParsedBitrate(value) {
  return Number.isFinite(value) && value > 0 ? value : null;
}

function readRemotePlaylist(url) {
  const failStage = (error) =>
    createStageError("hls-playlist-fetch", error, { url });
  return withTimeLimit(
    Effect.gen(function* () {
      const { response, finalUrl } = yield* fetchPublicRemoteUrl(url);
      const contents = yield* attempt(() => response.text());
      if (!response.ok) {
        return yield* Effect.fail(
          createStageError(
            "hls-playlist-fetch",
            new Error(
              `Failed to fetch playlist URL ${url} (status ${response.status}): ${contents.slice(0, 300)}`,
            ),
            { responseStatus: response.status, url },
          ),
        );
      }
      return { contents, finalUrl };
    }).pipe(Effect.scoped),
    {
      message: "playlist fetch timed out",
      milliseconds: HLS_PLAYLIST_FETCH_TIMEOUT_MS,
    },
  ).pipe(Effect.mapError(failStage));
}

function fetchHlsPlaylist({ requestId, url }) {
  return runWithRetry({
    details: {
      timeoutMs: HLS_PLAYLIST_FETCH_TIMEOUT_MS,
      url,
    },
    maxAttempts: HLS_PLAYLIST_FETCH_MAX_ATTEMPTS,
    requestId,
    stage: "hls-playlist-fetch",
    isRetryable: (error) => {
      if (error instanceof GroqUpstreamError) {
        return (
          GROQ_BACKPRESSURE_STATUSES.has(error.status) || error.status >= 500
        );
      }

      return isRetryableOperationError(error);
    },
    operation: () => {
      if (!isFixtureFileUrl(url)) return readRemotePlaylist(url);
      // A fixture file that cannot be read falls through to the remote fetch.
      return attempt((signal) =>
        readFile(fileURLToPath(new URL(url)), { encoding: "utf8", signal }),
      ).pipe(
        Effect.map((contents) => ({ contents, finalUrl: url })),
        Effect.catch(() => readRemotePlaylist(url)),
      );
    },
  });
}

function selectPreferredHlsAudioCandidate(
  mediaCandidates,
  preferredBitrateBitsPerSecond,
) {
  const targetBitrate =
    Number.isFinite(preferredBitrateBitsPerSecond) &&
    preferredBitrateBitsPerSecond > 0
      ? preferredBitrateBitsPerSecond
      : DEFAULT_HLS_TARGET_AUDIO_BITRATE_BITS_PER_SECOND;

  return mediaCandidates.reduce((best, candidate) => {
    if (best == null) {
      return candidate;
    }

    const candidateDistance = Math.abs(candidate.bitrate - targetBitrate);
    const bestDistance = Math.abs(best.bitrate - targetBitrate);

    if (candidateDistance !== bestDistance) {
      return candidateDistance < bestDistance ? candidate : best;
    }

    return candidate.bitrate < best.bitrate ? candidate : best;
  }, null);
}

function estimatePlaylistDurationMsFromContents(contents) {
  const lines = String(contents ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  let totalDurationMs = 0;

  for (const line of lines) {
    if (!line.startsWith("#EXTINF:")) {
      continue;
    }

    const durationSeconds = Number.parseFloat(
      line.slice("#EXTINF:".length).split(",", 1)[0],
    );
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      continue;
    }

    totalDurationMs += Math.round(durationSeconds * 1000);
  }

  return totalDurationMs > 0 ? totalDurationMs : null;
}

function resolveHlsAudioPlaylistUrl(
  masterUrl,
  masterContents,
  preferredBitrateBitsPerSecond = DEFAULT_HLS_TARGET_AUDIO_BITRATE_BITS_PER_SECOND,
) {
  const resolvedPreferredBitrateBitsPerSecond =
    Number.isFinite(preferredBitrateBitsPerSecond) &&
    preferredBitrateBitsPerSecond > 0
      ? preferredBitrateBitsPerSecond
      : DEFAULT_HLS_TARGET_AUDIO_BITRATE_BITS_PER_SECOND;
  const lines = masterContents
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const mediaCandidates = [];
  for (const line of lines) {
    if (!line.startsWith("#EXT-X-MEDIA:")) {
      continue;
    }
    const attributes = parseM3u8AttributeList(
      line.slice("#EXT-X-MEDIA:".length),
    );
    if (
      String(attributes.TYPE ?? "").toUpperCase() !== "AUDIO" ||
      typeof attributes.URI !== "string" ||
      attributes.URI.trim().length === 0
    ) {
      continue;
    }

    const absoluteUrl = new URL(attributes.URI, masterUrl).toString();
    mediaCandidates.push({
      bitrate: parseAudioBitrate(absoluteUrl, attributes["GROUP-ID"]),
      url: absoluteUrl,
    });
  }

  if (mediaCandidates.length > 0) {
    const fallbackCandidate =
      selectPreferredHlsAudioCandidate(
        mediaCandidates,
        preferredBitrateBitsPerSecond,
      ) ?? mediaCandidates[0];
    return {
      audioCandidateCount: mediaCandidates.length,
      mediaPlaylistUrl: fallbackCandidate.url,
      preferredBitrateBitsPerSecond: resolvedPreferredBitrateBitsPerSecond,
      selectedAudioBitrateBitsPerSecond: normalizeParsedBitrate(
        fallbackCandidate.bitrate,
      ),
      selectionReason: "audio-media-rendition",
    };
  }

  const inlineVariant = lines.find((line) => !line.startsWith("#"));
  if (inlineVariant && /\.m3u8(?:$|\?)/i.test(inlineVariant)) {
    const mediaPlaylistUrl = new URL(inlineVariant, masterUrl).toString();
    return {
      audioCandidateCount: 0,
      mediaPlaylistUrl,
      preferredBitrateBitsPerSecond: resolvedPreferredBitrateBitsPerSecond,
      selectedAudioBitrateBitsPerSecond: normalizeParsedBitrate(
        parseAudioBitrate(mediaPlaylistUrl, null),
      ),
      selectionReason: "inline-media-playlist",
    };
  }

  return {
    audioCandidateCount: 0,
    mediaPlaylistUrl: masterUrl,
    preferredBitrateBitsPerSecond: resolvedPreferredBitrateBitsPerSecond,
    selectedAudioBitrateBitsPerSecond: normalizeParsedBitrate(
      parseAudioBitrate(masterUrl, null),
    ),
    selectionReason: "source-url-fallback",
  };
}

export function resolveHlsMediaPlaylist(params) {
  return Effect.gen(function* () {
    const startedAt = Date.now();
    const { contents: masterContents, finalUrl: masterUrl } =
      yield* fetchHlsPlaylist({
        requestId: params.requestId,
        url: params.sourceUrl,
      });
    const sourceUrlClassification = classifyHlsSourceUrl(params.sourceUrl);
    if (masterContents.includes("#EXTINF:")) {
      logStage(
        params.requestId,
        "Resolved HLS source playlist without master expansion",
        {
          mediaPlaylistUrl: masterUrl,
          sourceUrl: params.sourceUrl,
          sourceUrlClassification,
        },
      );
      return {
        audioCandidateCount: 0,
        mediaPlaylistUrl: masterUrl,
        mediaPlaylistContents: masterContents,
        preferredAudioBitrateBitsPerSecond:
          DEFAULT_HLS_TARGET_AUDIO_BITRATE_BITS_PER_SECOND,
        selectedAudioSelectionReason: "source-is-media-playlist",
        selectedAudioBitrateBitsPerSecond: normalizeParsedBitrate(
          parseAudioBitrate(params.sourceUrl, null),
        ),
        sourceUrlClassification,
        resolutionDurationMs: Date.now() - startedAt,
      };
    }

    const resolved = yield* attemptSync(() =>
      resolveHlsAudioPlaylistUrl(masterUrl, masterContents),
    );
    let mediaPlaylist = yield* fetchHlsPlaylist({
      requestId: params.requestId,
      url: resolved.mediaPlaylistUrl,
    });
    let selectedResolution = resolved;
    let selectedAudioSelectionReason = resolved.selectionReason;
    const defaultCandidateDurationMs = estimatePlaylistDurationMsFromContents(
      mediaPlaylist.contents,
    );

    if (
      resolved.audioCandidateCount > 1 &&
      defaultCandidateDurationMs != null &&
      defaultCandidateDurationMs > DEFAULT_HLS_LONG_FORM_DURATION_THRESHOLD_MS
    ) {
      const longFormPreferredResolution = resolveHlsAudioPlaylistUrl(
        masterUrl,
        masterContents,
        DEFAULT_HLS_LONG_FORM_TARGET_AUDIO_BITRATE_BITS_PER_SECOND,
      );

      if (
        longFormPreferredResolution.mediaPlaylistUrl !==
        selectedResolution.mediaPlaylistUrl
      ) {
        mediaPlaylist = yield* fetchHlsPlaylist({
          requestId: params.requestId,
          url: longFormPreferredResolution.mediaPlaylistUrl,
        });
        selectedResolution = longFormPreferredResolution;
        selectedAudioSelectionReason =
          "long-form-lower-bitrate-audio-rendition";
      } else {
        selectedAudioSelectionReason = "long-form-default-audio-rendition";
      }
    }

    return {
      audioCandidateCount: selectedResolution.audioCandidateCount,
      mediaPlaylistUrl: mediaPlaylist.finalUrl,
      mediaPlaylistContents: mediaPlaylist.contents,
      preferredAudioBitrateBitsPerSecond:
        selectedResolution.preferredBitrateBitsPerSecond,
      selectedAudioBitrateBitsPerSecond:
        selectedResolution.selectedAudioBitrateBitsPerSecond,
      selectedAudioSelectionReason,
      sourceUrlClassification,
      resolutionDurationMs: Date.now() - startedAt,
    };
  });
}

export function findHlsPlanningBitrateBitsPerSecond(params) {
  const candidates = [
    {
      bitrateBitsPerSecond: params.selectedAudioBitrateBitsPerSecond,
      source: "master-playlist-selection",
    },
    {
      bitrateBitsPerSecond: normalizeParsedBitrate(
        parseAudioBitrate(params.mediaPlaylistUrl, null),
      ),
      source: "media-playlist-url",
    },
    {
      bitrateBitsPerSecond: normalizeParsedBitrate(
        parseAudioBitrate(params.initSegmentUrl, null),
      ),
      source: "init-segment-url",
    },
    {
      bitrateBitsPerSecond: normalizeParsedBitrate(
        parseAudioBitrate(params.segmentEntries[0]?.url, null),
      ),
      source: "first-segment-url",
    },
  ];

  const selectedCandidate = candidates.find(
    (candidate) =>
      Number.isFinite(candidate.bitrateBitsPerSecond) &&
      candidate.bitrateBitsPerSecond > 0,
  );

  if (selectedCandidate) {
    return selectedCandidate;
  }

  return {
    bitrateBitsPerSecond:
      DEFAULT_HLS_FALLBACK_ESTIMATED_BITRATE_BITS_PER_SECOND,
    source: "fallback-default",
  };
}
