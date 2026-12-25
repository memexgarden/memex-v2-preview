import { Effect } from "effect";
import { transcribeChunkBufferWithGroqRetryEffect } from "./groq-chunk-retry.mjs";
import { normalizeGroqResponseWithWords } from "./groq-section-merge.mjs";
import {
  GROQ_BACKPRESSURE_STATUSES,
  GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS,
  TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS,
} from "./worker-config.mjs";
import {
  createNoSpeechTranscriptionResponse,
  prepareAudioForSpeechTranscription,
} from "./speech-audio.mjs";
import { logStage, runLoggedStep } from "./stage-log.mjs";
import {
  attempt,
  attemptSync,
  fetchResponse,
  withTimeLimit,
} from "./worker-effects.mjs";
import {
  GroqUpstreamError,
  createStageError,
  resolveErrorStage,
  serializeErrorDetails,
} from "./worker-errors.mjs";
import {
  normalizeGroqResponse,
  shouldDiscardWhisperSegment,
} from "./whisper-responses.mjs";
import {
  isGroqNetworkConnectionLostError,
  isRetryableOperationError,
  isTransientHttpStatus,
} from "./operation-retry.mjs";

const GROQ_AUDIO_TRANSCRIPTION_URL =
  "https://api.groq.com/openai/v1/audio/transcriptions";
const GROQ_TRANSCRIPTION_MODEL = "whisper-large-v3-turbo";

function parseRetryAfterHeaderMs(rawValue) {
  if (!rawValue) return null;
  const seconds = Number(rawValue);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const targetMs = Date.parse(rawValue);
  return Number.isFinite(targetMs) ? Math.max(0, targetMs - Date.now()) : null;
}

function buildGroqForm({ includeWordTimestamps, preparedAudio }) {
  const formData = new FormData();
  formData.set(
    "file",
    new File([preparedAudio.audioBuffer], preparedAudio.fileName, {
      type: preparedAudio.contentType,
    }),
  );
  formData.set("model", GROQ_TRANSCRIPTION_MODEL);
  formData.set("response_format", "verbose_json");
  formData.append("timestamp_granularities[]", "segment");
  if (includeWordTimestamps) {
    formData.append("timestamp_granularities[]", "word");
  }
  formData.set("temperature", "0");
  return formData;
}

function requestGroqTranscription({
  groqApiKey,
  includeWordTimestamps,
  preparedAudio,
  timeoutMs,
}) {
  const failStage = (stage, error) =>
    createStageError(stage, error, {
      contentType: preparedAudio.contentType,
      fileName: preparedAudio.fileName,
    });

  // Groq can send its headers long before the transcript, so the limit covers
  // the body too.
  return withTimeLimit(
    Effect.gen(function* () {
      const body = yield* attemptSync(() =>
        buildGroqForm({ includeWordTimestamps, preparedAudio }),
      );
      const response = yield* fetchResponse(GROQ_AUDIO_TRANSCRIPTION_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${groqApiKey}`,
        },
        body,
      }).pipe(
        Effect.mapError((error) =>
          failStage("groq-audio-transcription-fetch", error),
        ),
      );

      if (!response.ok) {
        const errorBody = yield* attempt(() => response.text());
        return yield* Effect.fail(
          new GroqUpstreamError(
            response.status,
            errorBody,
            response.headers.get("x-request-id"),
            response.headers.get("x-groq-region"),
            response.headers.get("cf-ray"),
            parseRetryAfterHeaderMs(response.headers.get("retry-after")),
          ),
        );
      }

      return yield* attempt(() => response.json()).pipe(
        Effect.flatMap((parsed) =>
          attemptSync(() =>
            includeWordTimestamps
              ? normalizeGroqResponseWithWords(
                  parsed,
                  shouldDiscardWhisperSegment,
                )
              : normalizeGroqResponse(parsed),
          ),
        ),
        Effect.mapError((error) =>
          failStage("groq-audio-transcription-parse", error),
        ),
      );
    }).pipe(Effect.scoped),
    {
      message: "Groq transcription fetch timed out",
      milliseconds: timeoutMs,
      toError: (error) => failStage("groq-audio-transcription-fetch", error),
    },
  );
}

function transcribeChunkBufferWithGroq({
  audioBuffer,
  chunkIndex = null,
  contentType,
  fileName,
  groqApiKey,
  includeWordTimestamps = false,
  preserveSourceEncoding = false,
  requestId,
  timeoutMs = GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS,
}) {
  return Effect.gen(function* () {
    const preparedAudio = preserveSourceEncoding
      ? { audioBuffer, contentType, fileName }
      : yield* prepareAudioForSpeechTranscription({
          audioBuffer,
          outputFormat: "flac",
          requestId,
        });
    if (
      !preserveSourceEncoding &&
      preparedAudio.speechDurationMs < TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS
    ) {
      logStage(requestId, "Skipped Groq transcription for non-speech audio", {
        chunkIndex,
        speechDurationMs: preparedAudio.speechDurationMs,
      });
      return createNoSpeechTranscriptionResponse(
        preparedAudio.speechDurationMs,
      );
    }

    return yield* runLoggedStep({
      requestId,
      step: "groq-chunk-transcription",
      details: {
        chunkIndex,
        contentType: preparedAudio.contentType,
        fileName: preparedAudio.fileName,
        audioBytes: preparedAudio.audioBuffer.length,
        timeoutMs,
      },
      successDetails: (result) => ({
        chunkIndex,
        hasText: Boolean(result.text?.trim()),
        segmentCount: result.segments?.length ?? 0,
      }),
      operation: () =>
        requestGroqTranscription({
          groqApiKey,
          includeWordTimestamps,
          preparedAudio,
          timeoutMs,
        }),
    });
  });
}

export function transcribeChunkBufferWithGroqRetry({
  timeoutMs = GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS,
  ...params
}) {
  return transcribeChunkBufferWithGroqRetryEffect({
    ...params,
    backpressureStatuses: GROQ_BACKPRESSURE_STATUSES,
    createStageError,
    isGroqNetworkConnectionLostError,
    isGroqUpstreamError: (error) => error instanceof GroqUpstreamError,
    isRetryableOperationError,
    isTransientHttpStatus,
    logStage,
    resolveErrorStage,
    serializeErrorDetails,
    timeoutMs,
    transcribeChunkBufferWithGroq,
  });
}
