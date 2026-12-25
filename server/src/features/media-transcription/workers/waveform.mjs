import { Effect } from "effect";
import { access } from "node:fs/promises";
import {
  buildSubsetHlsPlaylistContents,
  parseRemoteHlsMediaPlaylist,
} from "./hls-playlist.mjs";
import { join } from "node:path";
import {
  LOCAL_MEDIA_ANALYSIS_TIMEOUT_MS,
  LOCAL_MEDIA_INPUT_ARGS,
} from "./worker-config.mjs";
import {
  isLikelyHlsUrl,
  resolveHlsMediaPlaylist,
} from "./hls-media-playlist.mjs";
import {
  assertHlsSegmentsAllowed,
  downloadRemoteMediaToFile,
} from "./remote-destination.mjs";
import { buildHlsFfmpegInput } from "./hls-ffmpeg-input.mjs";
import { runLoggedStep } from "./stage-log.mjs";
import { collectOutput, spawnFfmpeg } from "./ffmpeg-process.mjs";
import {
  attempt,
  attemptSync,
  withTempDir,
  withTimeLimit,
} from "./worker-effects.mjs";
import { normalizeErrorBodySnippet } from "./worker-errors.mjs";

const WAVEFORM_SAMPLE_COUNT = 256;
const WAVEFORM_PCM_SAMPLE_RATE = 1000;

function buildWaveformFromPcmBuffer(buffer) {
  const sampleCount = Math.floor(buffer.length / 2);
  if (sampleCount <= 0) {
    return [];
  }

  const bucketCount = Math.min(WAVEFORM_SAMPLE_COUNT, sampleCount);
  const buckets = Array.from({ length: bucketCount }, () => 0);

  for (let bucketIndex = 0; bucketIndex < bucketCount; bucketIndex += 1) {
    const startSample = Math.floor((bucketIndex / bucketCount) * sampleCount);
    const endSample = Math.max(
      startSample + 1,
      Math.floor(((bucketIndex + 1) / bucketCount) * sampleCount),
    );
    let peak = 0;
    for (
      let sampleIndex = startSample;
      sampleIndex < endSample;
      sampleIndex += 1
    ) {
      const amplitude = Math.abs(buffer.readInt16LE(sampleIndex * 2)) / 32768;
      if (amplitude > peak) {
        peak = amplitude;
      }
    }
    buckets[bucketIndex] = Number(peak.toFixed(4));
  }

  return buckets;
}

function resolveWaveformFfmpegInput({ requestId, session, tempDir }) {
  return Effect.gen(function* () {
    const hasLocalCopy = yield* attempt(() =>
      access(session.sourceCopyPath),
    ).pipe(Effect.isSuccess);
    if (hasLocalCopy) {
      return {
        args: [...LOCAL_MEDIA_INPUT_ARGS, "-i", session.sourceCopyPath],
      };
    }
    if (!session.mediaUrl) {
      return null;
    }

    if (!isLikelyHlsUrl(session.mediaUrl)) {
      const { outputPath } = yield* downloadRemoteMediaToFile({
        mediaUrl: session.mediaUrl,
        pathFor: () => join(tempDir, "source-media"),
      });
      return { args: [...LOCAL_MEDIA_INPUT_ARGS, "-i", outputPath] };
    }

    const { mediaPlaylistUrl, mediaPlaylistContents } =
      yield* resolveHlsMediaPlaylist({
        requestId,
        sourceUrl: session.mediaUrl,
      });
    const { initSegmentUrl, segmentEntries } = yield* attemptSync(() =>
      parseRemoteHlsMediaPlaylist({
        mediaPlaylistUrl,
        mediaPlaylistContents,
      }),
    );
    yield* assertHlsSegmentsAllowed({
      initSegmentUrl,
      mediaPlaylistUrl,
      segmentEntries,
    });
    return yield* attempt(() =>
      buildHlsFfmpegInput({
        mediaPlaylistUrl,
        playlistContents: buildSubsetHlsPlaylistContents({
          mediaSequence: 0,
          segments: segmentEntries,
        }),
        playlistPath: join(tempDir, "waveform.m3u8"),
      }),
    );
  });
}

function readWaveformPcm(ffmpegInput) {
  return Effect.gen(function* () {
    const stdinText = ffmpegInput.stdinText ?? null;
    const { child, ended } = yield* spawnFfmpeg({
      args: [
        "-hide_banner",
        "-nostdin",
        "-loglevel",
        "error",
        ...ffmpegInput.args,
        "-map",
        "0:a:0",
        "-ac",
        "1",
        "-ar",
        String(WAVEFORM_PCM_SAMPLE_RATE),
        "-f",
        "s16le",
        "pipe:1",
      ],
      env: ffmpegInput.env,
      stdinText,
      stdio: [stdinText == null ? "ignore" : "pipe", "pipe", "pipe"],
    });
    const readStdout = collectOutput(child.stdout);
    const readStderr = collectOutput(child.stderr);
    const { code } = yield* withTimeLimit(ended, {
      message: "Waveform ffmpeg timed out",
      milliseconds: LOCAL_MEDIA_ANALYSIS_TIMEOUT_MS,
    });
    if (code !== 0) {
      const stderrText = readStderr().toString("utf8").trim();
      return yield* Effect.fail(
        new Error(
          stderrText.length > 0
            ? `Waveform ffmpeg exited with code ${code}: ${normalizeErrorBodySnippet(stderrText)}`
            : `Waveform ffmpeg exited with code ${code}`,
        ),
      );
    }
    return readStdout();
  }).pipe(Effect.scoped);
}

export function generateWaveformFromSource({ requestId, session }) {
  return withTempDir("memex-waveform-source-", (tempDir) =>
    Effect.gen(function* () {
      const ffmpegInput = yield* resolveWaveformFfmpegInput({
        requestId,
        session,
        tempDir,
      });
      if (!ffmpegInput) {
        return null;
      }

      return yield* runLoggedStep({
        requestId,
        step: "session-waveform-generation",
        details: {
          sessionId: session.sessionId,
          sampleCount: WAVEFORM_SAMPLE_COUNT,
          sampleRate: WAVEFORM_PCM_SAMPLE_RATE,
          source: session.mediaUrl ? "url" : "uploaded-source-copy",
        },
        successDetails: (waveform) => ({
          generated: waveform != null,
          sampleCount: waveform?.samples?.length ?? 0,
        }),
        operation: () =>
          readWaveformPcm(ffmpegInput).pipe(
            Effect.map((pcm) => {
              const samples = buildWaveformFromPcmBuffer(pcm);
              if (samples.length === 0) {
                return null;
              }
              return {
                samples,
                sampleRate: WAVEFORM_PCM_SAMPLE_RATE,
                ...(session.mediaDurationMs
                  ? { duration: session.mediaDurationMs / 1000 }
                  : {}),
              };
            }),
          ),
      });
    }),
  );
}
