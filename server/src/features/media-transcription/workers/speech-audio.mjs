import { Effect } from "effect";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runFfmpegCommandWithTimeout } from "./ffmpeg-process.mjs";
import { TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS } from "./worker-config.mjs";
import { logStage } from "./stage-log.mjs";
import { attempt, withTempDir } from "./worker-effects.mjs";

const TRANSCRIPTION_AUDIO_SAMPLE_RATE = 16_000;
const TRANSCRIPTION_AUDIO_BYTES_PER_SECOND =
  TRANSCRIPTION_AUDIO_SAMPLE_RATE * 2;
const TRANSCRIPTION_AUDIO_DENOISE_FILTER =
  "highpass=f=80,lowpass=f=7600,afftdn=nr=15:nf=-45:om=o";
const TRANSCRIPTION_VAD_SILENCE_THRESHOLD_DB = -35;
const AUDIO_RECORDING_TRANSCRIPTION_FFMPEG_TIMEOUT_MS = 2 * 60 * 1000;

function getWavDataByteLength(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return 0;
  }

  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString("ascii", offset, offset + 4);
    const chunkLength = buffer.readUInt32LE(offset + 4);
    const nextOffset = offset + 8 + chunkLength + (chunkLength % 2);

    if (nextOffset > buffer.length) {
      return 0;
    }
    if (chunkId === "data") {
      return chunkLength;
    }

    offset = nextOffset;
  }

  return 0;
}

function getCanonicalWavDurationMs(buffer) {
  return Math.round(
    (getWavDataByteLength(buffer) / TRANSCRIPTION_AUDIO_BYTES_PER_SECOND) *
      1000,
  );
}

export function createNoSpeechTranscriptionResponse(durationAfterVadMs) {
  return {
    text: "",
    segments: [],
    transcription_info: {
      duration_after_vad:
        durationAfterVadMs > 0 ? durationAfterVadMs / 1000 : undefined,
    },
  };
}

export function prepareAudioForSpeechTranscription(params) {
  return withTempDir("memex-transcription-preprocess-", (tempDir) =>
    prepareAudioInDirectory({ ...params, tempDir }),
  );
}

function prepareAudioInDirectory({
  audioBuffer,
  outputFormat = "wav",
  requestId,
  tempDir,
}) {
  const inputPath = join(tempDir, "input");
  const cleanedPath = join(tempDir, "cleaned.wav");
  const cleanedFlacPath = join(tempDir, "cleaned.flac");
  const speechOnlyPath = join(tempDir, "speech-only.wav");

  return Effect.gen(function* () {
    yield* attempt((signal) => writeFile(inputPath, audioBuffer, { signal }));
    yield* runFfmpegCommandWithTimeout({
      args: [
        "-hide_banner",
        "-nostdin",
        "-y",
        "-i",
        inputPath,
        "-map",
        "0:a:0",
        "-vn",
        "-ac",
        "1",
        "-ar",
        String(TRANSCRIPTION_AUDIO_SAMPLE_RATE),
        "-af",
        TRANSCRIPTION_AUDIO_DENOISE_FILTER,
        "-c:a",
        "pcm_s16le",
        cleanedPath,
      ],
      cwd: tempDir,
      requestId,
      stage: "transcription-audio-denoise",
      timeoutMs: AUDIO_RECORDING_TRANSCRIPTION_FFMPEG_TIMEOUT_MS,
    });

    // The VAD pass keeps reading the canonical 16-bit WAV so its speech
    // duration stays measurable from the WAV data chunk; FLAC is only the
    // lossless upload encoding of the same denoised samples.
    yield* Effect.all(
      [
        runFfmpegCommandWithTimeout({
          args: [
            "-hide_banner",
            "-nostdin",
            "-y",
            "-i",
            cleanedPath,
            "-af",
            `silenceremove=start_periods=1:start_duration=${TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS / 1000}:start_threshold=${TRANSCRIPTION_VAD_SILENCE_THRESHOLD_DB}dB:stop_periods=-1:stop_duration=${TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS / 1000}:stop_threshold=${TRANSCRIPTION_VAD_SILENCE_THRESHOLD_DB}dB`,
            "-c:a",
            "pcm_s16le",
            speechOnlyPath,
          ],
          cwd: tempDir,
          requestId,
          stage: "transcription-vad-analysis",
          timeoutMs: AUDIO_RECORDING_TRANSCRIPTION_FFMPEG_TIMEOUT_MS,
        }),
        outputFormat === "flac"
          ? runFfmpegCommandWithTimeout({
              args: [
                "-hide_banner",
                "-nostdin",
                "-y",
                "-i",
                cleanedPath,
                "-c:a",
                "flac",
                cleanedFlacPath,
              ],
              cwd: tempDir,
              requestId,
              stage: "transcription-audio-flac-encode",
              timeoutMs: AUDIO_RECORDING_TRANSCRIPTION_FFMPEG_TIMEOUT_MS,
            })
          : Effect.void,
      ],
      { concurrency: "unbounded", discard: true },
    );

    const [cleanedAudio, speechOnlyAudio] = yield* Effect.all(
      [
        outputFormat === "flac" ? cleanedFlacPath : cleanedPath,
        speechOnlyPath,
      ].map((path) => attempt((signal) => readFile(path, { signal }))),
      { concurrency: "unbounded" },
    );
    const speechDurationMs = getCanonicalWavDurationMs(speechOnlyAudio);

    logStage(requestId, "Prepared audio for transcription", {
      cleanedAudioBytes: cleanedAudio.length,
      inputAudioBytes: audioBuffer.length,
      outputFormat,
      speechDetected:
        speechDurationMs >= TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS,
      speechDurationMs,
    });

    return {
      audioBuffer: cleanedAudio,
      contentType: outputFormat === "flac" ? "audio/flac" : "audio/wav",
      fileName: `transcription.${outputFormat}`,
      speechDurationMs,
    };
  });
}
