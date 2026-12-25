import { Effect } from "effect";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isRecord, safeJsonParse } from "./request-values.mjs";
import { runFfmpegCommandWithTimeout } from "./ffmpeg-process.mjs";
import {
  LOCAL_MEDIA_INPUT_ARGS,
  TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS,
  XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
  XAI_FILE_STT_MAX_ATTEMPTS,
} from "./worker-config.mjs";
import { downloadRemoteMediaToFile } from "./remote-destination.mjs";
import { prepareAudioForSpeechTranscription } from "./speech-audio.mjs";
import { logStage } from "./stage-log.mjs";
import {
  attempt,
  attemptSync,
  fetchResponse,
  withTempDir,
  withTimeLimit,
} from "./worker-effects.mjs";
import { createStageError, serializeErrorDetails } from "./worker-errors.mjs";
import { isTransientHttpStatus, runWithRetry } from "./operation-retry.mjs";

const XAI_SPEECH_TO_TEXT_URL = "https://api.x.ai/v1/stt";
const XAI_FILE_STT_FETCH_TIMEOUT_MS = Number.parseInt(
  process.env.XAI_FILE_STT_FETCH_TIMEOUT_MS ?? String(15 * 60 * 1000),
  10,
);

function summarizeXaiSpeechToTextResponse(value) {
  const words = Array.isArray(value?.words) ? value.words : [];
  const speakers = new Set();
  let wordsWithSpeaker = 0;

  for (const word of words) {
    if (!isRecord(word)) {
      continue;
    }

    if (word.speaker != null) {
      wordsWithSpeaker += 1;
      speakers.add(String(word.speaker));
    }
  }

  return {
    duration:
      typeof value?.duration === "number" && Number.isFinite(value.duration)
        ? value.duration
        : null,
    firstWord: words.find((word) => isRecord(word)) ?? null,
    hasText: typeof value?.text === "string" && value.text.trim().length > 0,
    speakers: Array.from(speakers).sort((left, right) =>
      left.localeCompare(right, undefined, { numeric: true }),
    ),
    topLevelKeys: isRecord(value) ? Object.keys(value).sort() : [],
    wordCount: words.length,
    wordsWithSpeaker,
  };
}

export function extractAudioTrackFromMp4({
  audioBitrate = "64k",
  inputPath,
  outputPath,
  requestId,
  stage,
}) {
  return runFfmpegCommandWithTimeout({
    args: [
      "-hide_banner",
      "-y",
      ...LOCAL_MEDIA_INPUT_ARGS,
      "-i",
      inputPath,
      "-map",
      "0:a:0",
      "-vn",
      "-c:a",
      "aac",
      "-b:a",
      audioBitrate,
      "-movflags",
      "+faststart",
      outputPath,
    ],
    cwd: dirname(outputPath),
    requestId,
    stage,
    timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
  });
}

function extractAudioFileFromMp4UrlForXai({
  audioBitrate = "64k",
  mediaUrl,
  requestId,
  tempDir,
}) {
  return Effect.gen(function* () {
    const audioPath = join(tempDir, "audio.m4a");
    const sourcePath = join(tempDir, "source-media");
    const startedAt = Date.now();

    yield* downloadRemoteMediaToFile({ mediaUrl, pathFor: () => sourcePath });
    yield* extractAudioTrackFromMp4({
      audioBitrate,
      inputPath: sourcePath,
      outputPath: audioPath,
      requestId,
      stage: "xai-file-stt-audio-extraction",
    });

    const audioBuffer = yield* attempt((signal) =>
      readFile(audioPath, { signal }),
    );

    return {
      audioBuffer,
      audioPath,
      contentType: "audio/mp4",
      durationMs: Date.now() - startedAt,
      fileName: "audio.m4a",
    };
  });
}

function buildXaiForm({ diarize, language, preparedAudio }) {
  const formData = new FormData();
  formData.set(
    "file",
    new File([preparedAudio.audioBuffer], preparedAudio.fileName, {
      type: preparedAudio.contentType,
    }),
  );
  formData.set("diarize", diarize ? "true" : "false");
  if (typeof language === "string" && language.trim().length > 0) {
    formData.set("language", language.trim());
  }
  return formData;
}

function requestXaiTranscription({
  diarize,
  language,
  preparedAudio,
  requestId,
  xaiApiKey,
}) {
  const startedAt = Date.now();
  return withTimeLimit(
    Effect.gen(function* () {
      const body = yield* attemptSync(() =>
        buildXaiForm({ diarize, language, preparedAudio }),
      );
      const response = yield* fetchResponse(XAI_SPEECH_TO_TEXT_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${xaiApiKey}`,
        },
        body,
      });
      const bodyText = yield* attempt(() => response.text());
      const parsedBody = safeJsonParse(bodyText);

      return {
        elapsedMs: Date.now() - startedAt,
        ok: response.ok,
        response: parsedBody ?? bodyText,
        responseContentType: response.headers.get("content-type"),
        responseTextLength: bodyText.length,
        status: response.status,
        summary:
          parsedBody != null
            ? yield* attemptSync(() =>
                summarizeXaiSpeechToTextResponse(parsedBody),
              )
            : null,
        upstreamRequestId:
          response.headers.get("x-request-id") ??
          response.headers.get("xai-request-id"),
      };
    }).pipe(Effect.scoped),
    {
      message: "xAI speech-to-text fetch timed out",
      milliseconds: XAI_FILE_STT_FETCH_TIMEOUT_MS,
    },
  ).pipe(
    Effect.mapError((error) =>
      createStageError("xai-file-stt-fetch", error, {
        contentType: preparedAudio.contentType,
        fileName: preparedAudio.fileName,
        requestId,
      }),
    ),
  );
}

function transcribeAudioFileWithXai({
  audioBuffer,
  contentType,
  diarize = true,
  fileName,
  language = null,
  preserveSourceEncoding = false,
  requestId,
  xaiApiKey,
}) {
  return Effect.gen(function* () {
    const preparedAudio = preserveSourceEncoding
      ? { audioBuffer, contentType, fileName }
      : yield* prepareAudioForSpeechTranscription({ audioBuffer, requestId });
    if (
      !preserveSourceEncoding &&
      preparedAudio.speechDurationMs < TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS
    ) {
      logStage(requestId, "Skipped xAI transcription for non-speech audio", {
        speechDurationMs: preparedAudio.speechDurationMs,
      });
      return {
        elapsedMs: 0,
        ok: true,
        response: {
          text: "",
          words: [],
        },
        responseContentType: "application/json",
        responseTextLength: 0,
        status: 200,
        summary: {
          duration: preparedAudio.speechDurationMs / 1000,
          firstWord: null,
          hasText: false,
          speakers: [],
          topLevelKeys: ["text", "words"],
          wordCount: 0,
          wordsWithSpeaker: 0,
        },
        upstreamRequestId: null,
      };
    }

    return yield* requestXaiTranscription({
      diarize,
      language,
      preparedAudio,
      requestId,
      xaiApiKey,
    });
  });
}

export function transcribeAudioFileWithXaiRetry({
  maxAttempts = XAI_FILE_STT_MAX_ATTEMPTS,
  retryDetails = {},
  ...args
}) {
  return runWithRetry({
    details: {
      contentType: args.contentType,
      fileName: args.fileName,
      ...retryDetails,
    },
    maxAttempts,
    operation: (attemptNumber) =>
      Effect.gen(function* () {
        const result = yield* transcribeAudioFileWithXai(args);

        if (!result.ok && isTransientHttpStatus(result.status)) {
          return yield* Effect.fail(
            createStageError(
              "xai-file-stt-upstream-status",
              new Error(
                `xAI speech-to-text returned retryable HTTP ${result.status}`,
              ),
              {
                attempt: attemptNumber,
                contentType: args.contentType,
                fileName: args.fileName,
                responseTextLength: result.responseTextLength,
                status: result.status,
                upstreamRequestId: result.upstreamRequestId,
                ...retryDetails,
              },
            ),
          );
        }

        return {
          ...result,
          attempts: attemptNumber,
        };
      }),
    requestId: args.requestId,
    stage: "xai-file-stt",
  });
}

export function buildFailedXaiFileSttResult({
  attempts,
  error,
  elapsedMs = null,
}) {
  const errorDetails = serializeErrorDetails(error);

  return {
    attempts,
    elapsedMs,
    errorDetails,
    ok: false,
    response: {
      error: error instanceof Error ? error.message : String(error),
      details: errorDetails,
    },
    responseContentType: null,
    responseTextLength: 0,
    status: null,
    summary: null,
    upstreamRequestId: null,
  };
}

export function transcribeMp4UrlAudioFileWithXai({
  audioBitrate = "64k",
  diarize = true,
  language = null,
  mediaUrl,
  requestId,
  xaiApiKey,
}) {
  return withTempDir("xai-file-stt-", (tempDir) =>
    Effect.gen(function* () {
      const startedAt = Date.now();
      const extractedAudio = yield* extractAudioFileFromMp4UrlForXai({
        audioBitrate,
        mediaUrl,
        requestId,
        tempDir,
      });
      const xai = yield* transcribeAudioFileWithXai({
        audioBuffer: extractedAudio.audioBuffer,
        contentType: extractedAudio.contentType,
        diarize,
        fileName: extractedAudio.fileName,
        language,
        requestId,
        xaiApiKey,
      });

      return {
        audio: {
          bitrate: audioBitrate,
          bytes: extractedAudio.audioBuffer.length,
          contentType: extractedAudio.contentType,
          extractionElapsedMs: extractedAudio.durationMs,
          fileName: extractedAudio.fileName,
        },
        elapsedMs: Date.now() - startedAt,
        request: {
          diarize,
          language:
            typeof language === "string" && language.trim().length > 0
              ? language.trim()
              : null,
          sourceUrl: mediaUrl,
        },
        xai,
      };
    }),
  );
}
