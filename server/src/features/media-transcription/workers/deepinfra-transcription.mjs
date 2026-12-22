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
  DeepInfraUpstreamError,
  createStageError,
  createTimeoutError,
  resolveErrorStage,
  serializeErrorDetails,
} from "./worker-errors.mjs";
import { normalizeDeepInfraResponse } from "./whisper-responses.mjs";
import { delay, isRetryableOperationError } from "./operation-retry.mjs";

const DEEPINFRA_AUDIO_TRANSCRIPTION_URL = `https://api.deepinfra.com/v1/inference/${DEEPINFRA_SPEECH_MODEL}`;
const DEEPINFRA_TRANSCRIPTION_FETCH_TIMEOUT_MS = 75 * 1000;

async function transcribeChunkBufferWithDeepInfra({
  audioBuffer,
  chunkIndex = null,
  contentType,
  deepinfraApiKey,
  fileName,
  requestId,
}) {
  const preparedAudio = await prepareAudioForSpeechTranscription({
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
    return createNoSpeechTranscriptionResponse(preparedAudio.speechDurationMs);
  }

  return runLoggedStep({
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
    operation: async () => {
      const formData = new FormData();
      formData.set(
        "audio",
        new File([preparedAudio.audioBuffer], preparedAudio.fileName, {
          type: preparedAudio.contentType,
        }),
      );

      let response;
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => {
        controller.abort(
          createTimeoutError(
            `DeepInfra transcription fetch timed out after ${DEEPINFRA_TRANSCRIPTION_FETCH_TIMEOUT_MS}ms`,
          ),
        );
      }, DEEPINFRA_TRANSCRIPTION_FETCH_TIMEOUT_MS);
      try {
        response = await fetch(DEEPINFRA_AUDIO_TRANSCRIPTION_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${deepinfraApiKey}`,
          },
          body: formData,
          signal: controller.signal,
        });
      } catch (error) {
        throw createStageError("deepinfra-audio-transcription-fetch", error, {
          contentType: preparedAudio.contentType,
          fileName: preparedAudio.fileName,
        });
      } finally {
        clearTimeout(timeoutHandle);
      }

      if (!response.ok) {
        const body = await response.text();
        throw new DeepInfraUpstreamError(
          response.status,
          body,
          response.headers.get("x-request-id"),
        );
      }

      try {
        return normalizeDeepInfraResponse(await response.json());
      } catch (error) {
        throw createStageError("deepinfra-audio-transcription-parse", error, {
          contentType: preparedAudio.contentType,
          fileName: preparedAudio.fileName,
        });
      }
    },
  });
}

export async function transcribeChunkBufferWithDeepInfraRetry({
  audioBuffer,
  chunkIndex,
  contentType,
  deepinfraApiKey,
  fileName,
  maxAttempts,
  requestId,
}) {
  let attempt = 0;
  let lastError = null;

  while (attempt < maxAttempts) {
    try {
      return await transcribeChunkBufferWithDeepInfra({
        audioBuffer,
        chunkIndex,
        contentType,
        deepinfraApiKey,
        fileName,
        requestId,
      });
    } catch (error) {
      lastError = error;
      const status =
        error instanceof DeepInfraUpstreamError ? error.status : null;
      const retryable =
        attempt + 1 < maxAttempts && isRetryableOperationError(error);
      const stage = resolveErrorStage(error);

      logStage(requestId, "DeepInfra chunk upload failed", {
        attempt: attempt + 1,
        chunkIndex,
        status,
        retryable,
        stage,
        message: error instanceof Error ? error.message : String(error),
        errorDetails: serializeErrorDetails(error),
      });

      attempt += 1;
      if (!retryable || attempt >= maxAttempts) {
        break;
      }

      await delay(200 * 2 ** (attempt - 1) + Math.floor(Math.random() * 120));
    }
  }

  throw createStageError(
    "deepinfra-chunk-transcription-retry-exhausted",
    lastError ?? new Error("DeepInfra chunk upload failed"),
    {
      attempts: attempt,
      chunkIndex,
      contentType,
      fileName,
      retryBudget: maxAttempts,
    },
  );
}
