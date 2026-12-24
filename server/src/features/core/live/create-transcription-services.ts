import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { AssemblyAIService } from "../../assembly-ai/services/assembly-ai-service";
import type { MediaTranscriptionServiceInterface } from "../../media-transcription/types";
import type { AssemblyAIServiceInterface } from "../services/types";
import { attempt } from "../utils/attempt";
import { getEnv } from "../utils/env";
import { memoizeAsyncFactory, memoizeSyncFactory } from "../utils/lazy";
import {
  getPositiveIntegerEnvValue,
  resolveMediaTranscriptionServiceUrl,
} from "./backend-services-helpers";
import type { XaiSpeechToTextServiceInterface } from "../../xai/services/types";

export function createAssemblyAIService(): AssemblyAIServiceInterface {
  const getAssemblyAI = memoizeSyncFactory(
    () =>
      new AssemblyAIService({
        apiKey: getEnv("ASSEMBLY_AI_API_KEY"),
      }),
  );
  return {
    transcribeAudioFile: async (audioUrl, options) =>
      getAssemblyAI().transcribeAudioFile(audioUrl, options),
    transcribeAudioBuffer: async (audioBuffer, options) =>
      getAssemblyAI().transcribeAudioBuffer(audioBuffer, options),
    getTranscriptStatus: async (transcriptId) =>
      getAssemblyAI().getTranscriptStatus(transcriptId),
  };
}

export function createMediaTranscriptionService(
  logger: LoggerServiceInterface,
): MediaTranscriptionServiceInterface {
  const mediaTranscriptionRequestTimeoutMs = getPositiveIntegerEnvValue(
    "MEDIA_TRANSCRIPTION_REQUEST_TIMEOUT_MS",
  );
  const mediaTranscriptionMaxAttempts = getPositiveIntegerEnvValue(
    "MEDIA_TRANSCRIPTION_REQUEST_MAX_ATTEMPTS",
  );
  const getMediaTranscription = memoizeAsyncFactory(async () => {
    const { MediaTranscriptionService } =
      await import("../../media-transcription/services/media-transcription-service.js");
    return new MediaTranscriptionService({
      logger,
      serviceUrl: resolveMediaTranscriptionServiceUrl(),
      authToken: getEnv("MEDIA_TRANSCRIPTION_SERVICE_TOKEN"),
      requestTimeoutMs: mediaTranscriptionRequestTimeoutMs,
      maxAttempts: mediaTranscriptionMaxAttempts,
    });
  });
  return {
    transcribeMediaUrl: (url, options) =>
      Effect.flatMap(attempt(getMediaTranscription), (service) =>
        service.transcribeMediaUrl(url, options),
      ),
    transcribeMediaBytes: (media, options) =>
      Effect.flatMap(attempt(getMediaTranscription), (service) =>
        service.transcribeMediaBytes(media, options),
      ),
  };
}

export function createXaiSpeechToTextService(): XaiSpeechToTextServiceInterface {
  const xaiSpeechToTextRequestTimeoutMs = getPositiveIntegerEnvValue(
    "XAI_SPEECH_TO_TEXT_REQUEST_TIMEOUT_MS",
  );
  const getXaiSpeechToText = memoizeAsyncFactory(async () => {
    const { XaiSpeechToTextService } =
      await import("../../xai/services/xai-speech-to-text-service.js");
    return new XaiSpeechToTextService({
      apiKey: getEnv("XAI_API_KEY"),
      requestTimeoutMs: xaiSpeechToTextRequestTimeoutMs,
    });
  });
  return {
    transcribeMediaUrl: (url, options) =>
      Effect.flatMap(attempt(getXaiSpeechToText), (service) =>
        service.transcribeMediaUrl(url, options),
      ),
  };
}
