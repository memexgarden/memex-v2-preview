import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  buildSubsetHlsPlaylistContents,
  parseRemoteHlsMediaPlaylist,
} from "./hls-playlist.mjs";
import { join } from "node:path";
import { LOCAL_MEDIA_INPUT_ARGS } from "./worker-config.mjs";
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
import { resolveFfmpegBin } from "./ffmpeg-process.mjs";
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

async function resolveWaveformFfmpegInput({ requestId, session }) {
  const localInput = await access(session.sourceCopyPath).then(
    () => session.sourceCopyPath,
    () => null,
  );
  if (localInput) {
    return { args: [...LOCAL_MEDIA_INPUT_ARGS, "-i", localInput] };
  }
  if (!session.mediaUrl) {
    return null;
  }

  const tempDir = await mkdtemp(join(tmpdir(), "memex-waveform-source-"));
  try {
    if (!isLikelyHlsUrl(session.mediaUrl)) {
      const sourcePath = join(tempDir, "source-media");
      await downloadRemoteMediaToFile({
        mediaUrl: session.mediaUrl,
        outputPath: sourcePath,
      });
      return {
        args: [...LOCAL_MEDIA_INPUT_ARGS, "-i", sourcePath],
        tempDir,
      };
    }

    const { mediaPlaylistUrl, mediaPlaylistContents } =
      await resolveHlsMediaPlaylist({
        requestId,
        sourceUrl: session.mediaUrl,
      });
    const { initSegmentUrl, segmentEntries } = parseRemoteHlsMediaPlaylist({
      mediaPlaylistUrl,
      mediaPlaylistContents,
    });
    await assertHlsSegmentsAllowed({
      initSegmentUrl,
      mediaPlaylistUrl,
      segmentEntries,
    });
    return {
      ...(await buildHlsFfmpegInput({
        mediaPlaylistUrl,
        playlistContents: buildSubsetHlsPlaylistContents({
          mediaSequence: 0,
          segments: segmentEntries,
        }),
        playlistPath: join(tempDir, "waveform.m3u8"),
      })),
      tempDir,
    };
  } catch (error) {
    await rm(tempDir, { recursive: true, force: true });
    throw error;
  }
}

export async function generateWaveformFromSource({ requestId, session }) {
  const ffmpegInput = await resolveWaveformFfmpegInput({
    requestId,
    session,
  });
  if (!ffmpegInput) {
    return null;
  }

  const waveformStep = runLoggedStep({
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
    operation: async () => {
      const ffmpeg = spawn(
        resolveFfmpegBin(),
        [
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
        {
          env: ffmpegInput.env,
          stdio: [
            ffmpegInput.stdinText == null ? "ignore" : "pipe",
            "pipe",
            "pipe",
          ],
        },
      );
      if (ffmpegInput.stdinText != null) {
        ffmpeg.stdin.on("error", () => undefined);
        ffmpeg.stdin.end(ffmpegInput.stdinText);
      }
      const stdoutChunks = [];
      let stderrText = "";
      ffmpeg.stdout.on("data", (chunk) => {
        stdoutChunks.push(chunk);
      });
      ffmpeg.stderr.on("data", (chunk) => {
        stderrText += chunk.toString();
      });

      const [code] = await once(ffmpeg, "close");
      if (code !== 0) {
        throw new Error(
          stderrText.trim().length > 0
            ? `Waveform ffmpeg exited with code ${code}: ${normalizeErrorBodySnippet(stderrText)}`
            : `Waveform ffmpeg exited with code ${code}`,
        );
      }

      const samples = buildWaveformFromPcmBuffer(Buffer.concat(stdoutChunks));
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
    },
  });

  return waveformStep.finally(async () => {
    if (ffmpegInput.tempDir) {
      await rm(ffmpegInput.tempDir, { recursive: true, force: true });
    }
  });
}
