import { getRequestChunkStrategy } from "./chunk-strategy.mjs";
import { normalizeChunkedXaiResultToTranscriptionResponse } from "./diarized-segments.mjs";
import { shouldForceTranscodeDirectMedia } from "./direct-media-types.mjs";
import { transcribeWithElevenLabs } from "./elevenlabs-transcription.mjs";
import {
  sendJson,
  sendMissingAudioStream,
  sendRequestError,
  sendUpstreamError,
} from "./http-messages.mjs";
import { parsePositiveNumber } from "./request-values.mjs";
import { transcribeMediaUrlsWithSpeakerReconciliation } from "./speaker-reconciliation.mjs";
import { logStage } from "./stage-log.mjs";
import {
  parseChunkedXaiOptions,
  parseLanguageOption,
  parseSpeakerMatchOptions,
} from "./transcribe-options.mjs";
import { buildEmptyTranscriptionResponse } from "./whisper-responses.mjs";
import {
  ENABLE_DEEPINFRA_PRIMARY_TRANSCRIPTION,
  XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
} from "./worker-config.mjs";
import {
  DeepInfraUpstreamError,
  ElevenLabsUpstreamError,
  GroqUpstreamError,
  isMissingAudioStreamError,
  isZeroTranscribableChunksError,
  serializeErrorDetails,
} from "./worker-errors.mjs";

async function transcribeUrlWithSpeakers({
  elevenLabsApiKey,
  mediaUrl,
  payload,
  progressHooks,
  provider,
  requestId,
  response,
}) {
  const transcription = await transcribeMediaUrlsWithSpeakerReconciliation({
    ...parseSpeakerMatchOptions(payload),
    chunkDurationSeconds: parsePositiveNumber(
      payload?.chunkDurationSeconds,
      XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
    ),
    elevenLabsApiKey,
    mediaUrls: [mediaUrl],
    ...progressHooks,
    provider,
    requestId,
  });
  sendJson(response, 200, transcription, { "x-request-id": requestId });
}

async function transcribeUrlWithXai({
  includeSpeakerId,
  mediaUrl,
  payload,
  progressHooks,
  requestId,
  response,
  transcribeMp4UrlChunkedAudioFileWithXai,
}) {
  const xaiApiKey = process.env.XAI_API_KEY?.trim() ?? "";
  if (!xaiApiKey) {
    sendRequestError({
      error: "Missing XAI_API_KEY configuration",
      requestId,
      response,
      status: 500,
    });
    return;
  }

  const chunkedResult = await transcribeMp4UrlChunkedAudioFileWithXai({
    ...parseChunkedXaiOptions(payload),
    diarize: includeSpeakerId,
    mediaUrl,
    ...progressHooks,
    requestId,
    xaiApiKey,
  });
  if (chunkedResult.sourceMedia?.successfulChunkCount === 0) {
    sendRequestError({
      error: "xAI transcription produced no successful chunks",
      requestId,
      response,
      status: 502,
    });
    return;
  }

  sendJson(
    response,
    200,
    normalizeChunkedXaiResultToTranscriptionResponse(chunkedResult),
    { "x-request-id": requestId },
  );
}

async function transcribeUrlWithElevenLabs({
  elevenLabsApiKey,
  includeSpeakerId,
  mediaUrl,
  payload,
  progressHooks,
  requestId,
  response,
}) {
  if (!elevenLabsApiKey) {
    sendRequestError({
      error: "Missing ELEVENLABS_API_KEY configuration",
      requestId,
      response,
      status: 500,
    });
    return;
  }

  try {
    // ElevenLabs transcribes the whole file in one
    // request, so it reports a single chunk.
    progressHooks.onChunkPlan?.({ chunkCount: 1 });
    const transcription = await transcribeWithElevenLabs({
      diarize: includeSpeakerId,
      elevenLabsApiKey,
      language: parseLanguageOption(payload),
      mediaUrl,
      requestId,
    });
    progressHooks.onChunkTranscription?.({
      chunkIndex: 0,
      endMs: Number(transcription?.transcription_info?.duration) * 1000,
      segments: transcription?.segments,
      startMs: 0,
    });

    sendJson(response, 200, transcription, { "x-request-id": requestId });
  } catch (error) {
    if (error instanceof ElevenLabsUpstreamError) {
      sendUpstreamError({ error, requestId, response });
      return;
    }

    throw error;
  }
}

function sendDirectTranscriptionError({ error, requestId, response }) {
  if (
    error instanceof GroqUpstreamError ||
    error instanceof DeepInfraUpstreamError
  ) {
    sendUpstreamError({ error, requestId, response });
    return;
  }

  if (isMissingAudioStreamError(error)) {
    sendMissingAudioStream({
      headers: { "x-request-id": requestId },
      requestId,
      response,
    });
    return;
  }

  if (isZeroTranscribableChunksError(error)) {
    logStage(requestId, "Transcription downgraded to empty transcript", {
      errorDetails: serializeErrorDetails(error),
    });
    sendJson(
      response,
      200,
      buildEmptyTranscriptionResponse({ mediaDurationMs: null }),
      { "x-request-id": requestId },
    );
    return;
  }

  throw error;
}

async function transcribeUrlWithGroq({
  groqLimits,
  logger,
  mediaUrl,
  payload,
  progressHooks,
  requestId,
  response,
  transcribeMediaUrlDirect,
}) {
  const deepinfraApiKey = ENABLE_DEEPINFRA_PRIMARY_TRANSCRIPTION
    ? (process.env.DEEPINFRA_API_KEY?.trim() ?? "")
    : "";
  const groqApiKey = process.env.GROQ_API_KEY?.trim() ?? "";
  if (!groqApiKey) {
    sendRequestError({
      error: "Missing GROQ_API_KEY configuration",
      requestId,
      response,
      status: 500,
    });
    return;
  }

  try {
    const transcription = await transcribeMediaUrlDirect({
      chunkStrategy: getRequestChunkStrategy(payload),
      deepinfraApiKey,
      forceTranscode: shouldForceTranscodeDirectMedia({
        mediaMimeType: payload?.mediaMimeType,
        mediaUrl,
      }),
      groqApiKey,
      logger,
      ...groqLimits,
      mediaMimeType:
        typeof payload?.mediaMimeType === "string"
          ? payload.mediaMimeType.trim()
          : null,
      mediaUrl,
      ...progressHooks,
      requestId,
    });

    sendJson(response, 200, transcription, { "x-request-id": requestId });
  } catch (error) {
    sendDirectTranscriptionError({ error, requestId, response });
  }
}

export async function transcribeRemoteMedia({
  elevenLabsApiKey,
  groqLimits,
  includeSpeakerId,
  logger,
  mediaUrl,
  payload,
  progressHooks,
  provider,
  requestId,
  response,
  transcribeMediaUrlDirect,
  transcribeMp4UrlChunkedAudioFileWithXai,
}) {
  if (includeSpeakerId && (provider === "xai" || provider === "elevenlabs")) {
    await transcribeUrlWithSpeakers({
      elevenLabsApiKey,
      mediaUrl,
      payload,
      progressHooks,
      provider,
      requestId,
      response,
    });
    return;
  }

  if (provider === "xai") {
    await transcribeUrlWithXai({
      includeSpeakerId,
      mediaUrl,
      payload,
      progressHooks,
      requestId,
      response,
      transcribeMp4UrlChunkedAudioFileWithXai,
    });
    return;
  }

  if (provider === "elevenlabs") {
    await transcribeUrlWithElevenLabs({
      elevenLabsApiKey,
      includeSpeakerId,
      mediaUrl,
      payload,
      progressHooks,
      requestId,
      response,
    });
    return;
  }

  if (includeSpeakerId) {
    sendRequestError({
      error: "Groq transcription does not support speaker identification",
      requestId,
      response,
      status: 400,
    });
    return;
  }

  await transcribeUrlWithGroq({
    groqLimits,
    logger,
    mediaUrl,
    payload,
    progressHooks,
    requestId,
    response,
    transcribeMediaUrlDirect,
  });
}
