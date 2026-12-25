import { Effect, Result } from "effect";
import {
  DEEPINFRA_SPEECH_MODEL,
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
  DeepInfraUpstreamError,
  createStageError,
  resolveErrorStage,
  serializeErrorDetails,
} from "./worker-errors.mjs";
import { normalizeDeepInfraResponse } from "./whisper-responses.mjs";
import { isRetryableOperationError } from "./operation-retry.mjs";

const DEEPINFRA_AUDIO_TRANSCRIPTION_URL = `https://api.deepinfra.com/v1/inference/${DEEPINFRA_SPEECH_MODEL}`;
const DEEPINFRA_TRANSCRIPTION_FETCH_TIMEOUT_MS = 75 * 1000;

function buildDeepInfraForm(preparedAudio) {
  const formData = new FormData();
  formData.set(
    "audio",
    new File([preparedAudio.audioBuffer], preparedAudio.fileName, {
      type: preparedAudio.contentType,
    }),
  );
  return formData;
}

function requestDeepInfraTranscription({ deepinfraApiKey, preparedAudio }) {
  const failStage = (stage, error) =>
    createStageError(stage, error, {
      contentType: preparedAudio.contentType,
      fileName: preparedAudio.fileName,
    });

  return withTimeLimit(
    Effect.gen(function* () {
      const body = yield* attemptSync(() => buildDeepInfraForm(preparedAudio));
      const response = yield* fetchResponse(DEEPINFRA_AUDIO_TRANSCRIPTION_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${deepinfraApiKey}`,
        },
        body,
      }).pipe(
        Effect.mapError((error) =>
          failStage("deepinfra-audio-transcription-fetch", error),
        ),
      );

      if (!response.ok) {
        const errorBody = yield* attempt(() => response.text());
        return yield* Effect.fail(
          new DeepInfraUpstreamError(
            response.status,
            errorBody,
            response.headers.get("x-request-id"),
          ),
        );
      }

      return yield* attempt(() => response.json()).pipe(
        Effect.flatMap((parsed) =>
          attemptSync(() => normalizeDeepInfraResponse(parsed)),
        ),
        Effect.mapError((error) =>
          failStage("deepinfra-audio-transcription-parse", error),
        ),
      );
    }).pipe(Effect.scoped),
    {
      message: "DeepInfra transcription fetch timed out",
      milliseconds: DEEPINFRA_TRANSCRIPTION_FETCH_TIMEOUT_MS,
      toError: (error) =>
        failStage("deepinfra-audio-transcription-fetch", error),
    },
  );
}

function transcribeChunkBufferWithDeepInfra({
  audioBuffer,
  chunkIndex = null,
  deepinfraApiKey,
  requestId,
}) {
  return Effect.gen(function* () {
    const preparedAudio = yield* prepareAudioForSpeechTranscription({
      audioBuffer,
      requestId,
    });
    if (
      preparedAudio.speechDurationMs < TRANSCRIPTION_VAD_MIN_SPEECH_DURATION_MS
    ) {
      logStage(
        requestId,
        "Skipped DeepInfra transcription for non-speech audio",
        {
          chunkIndex,
          speechDurationMs: preparedAudio.speechDurationMs,
        },
      );
      return createNoSpeechTranscriptionResponse(
        preparedAudio.speechDurationMs,
      );
    }

    return yield* runLoggedStep({
      requestId,
      step: "deepinfra-chunk-transcription",
      details: {
        chunkIndex,
        contentType: preparedAudio.contentType,
        fileName: preparedAudio.fileName,
        audioBytes: preparedAudio.audioBuffer.length,
        model: DEEPINFRA_SPEECH_MODEL,
        timeoutMs: DEEPINFRA_TRANSCRIPTION_FETCH_TIMEOUT_MS,
      },
      successDetails: (result) => ({
        chunkIndex,
        hasText: Boolean(result.text?.trim()),
        segmentCount: result.segments?.length ?? 0,
      }),
      operation: () =>
        requestDeepInfraTranscription({ deepinfraApiKey, preparedAudio }),
    });
  });
}

export function transcribeChunkBufferWithDeepInfraRetry({
  audioBuffer,
  chunkIndex,
  contentType,
  deepinfraApiKey,
  fileName,
  maxAttempts,
  requestId,
}) {
  return Effect.gen(function* () {
    let attempts = 0;
    let lastError = null;

    while (attempts < maxAttempts) {
      const outcome = yield* Effect.result(
        transcribeChunkBufferWithDeepInfra({
          audioBuffer,
          chunkIndex,
          deepinfraApiKey,
          requestId,
        }),
      );
      if (Result.isSuccess(outcome)) {
        return outcome.success;
      }

      const error = outcome.failure;
      lastError = error;
      attempts += 1;
      const retryable =
        attempts < maxAttempts && isRetryableOperationError(error);
      logStage(requestId, "DeepInfra chunk upload failed", {
        attempt: attempts,
        chunkIndex,
        status: error instanceof DeepInfraUpstreamError ? error.status : null,
        retryable,
        stage: resolveErrorStage(error),
        message: error instanceof Error ? error.message : String(error),
        errorDetails: serializeErrorDetails(error),
      });
      if (!retryable) {
        break;
      }

      yield* Effect.sleep(
        200 * 2 ** (attempts - 1) + Math.floor(Math.random() * 120),
      );
    }

    return yield* Effect.fail(
      createStageError(
        "deepinfra-chunk-transcription-retry-exhausted",
        lastError ?? new Error("DeepInfra chunk upload failed"),
        {
          attempts,
          chunkIndex,
          contentType,
          fileName,
          retryBudget: maxAttempts,
        },
      ),
    );
  });
}
