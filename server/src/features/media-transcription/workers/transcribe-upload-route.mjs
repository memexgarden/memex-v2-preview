import { Effect } from "effect";
import { getRequestChunkStrategy } from "./chunk-strategy.mjs";
import { inferUploadedMediaInputFormatHint } from "./direct-media-types.mjs";
import { transcribeWithElevenLabs } from "./elevenlabs-transcription.mjs";
import {
  sendGroqRefusal,
  sendJson,
  sendRequestError,
  sendUpstreamError,
} from "./http-messages.mjs";
import { transcribeUploadedMediaBytesWithGroq } from "./media-url-transcription.mjs";
import { logStage } from "./stage-log.mjs";
import { parseLanguageOption } from "./transcribe-options.mjs";
import { buildEmptyTranscriptionResponse } from "./whisper-responses.mjs";
import {
  ElevenLabsUpstreamError,
  GroqUpstreamError,
  isZeroTranscribableChunksError,
  serializeErrorDetails,
} from "./worker-errors.mjs";

function transcribeUploadWithElevenLabs({
  elevenLabsApiKey,
  includeSpeakerId,
  mediaBytes,
  payload,
  requestId,
  response,
}) {
  return Effect.gen(function* () {
    if (!elevenLabsApiKey) {
      sendRequestError({
        error: "Missing ELEVENLABS_API_KEY configuration",
        requestId,
        response,
        status: 500,
      });
      return;
    }

    yield* Effect.gen(function* () {
      const transcription = yield* transcribeWithElevenLabs({
        diarize: includeSpeakerId,
        elevenLabsApiKey,
        file: new File(
          [mediaBytes.bytes],
          mediaBytes.fileName || "audio-recording",
          { type: mediaBytes.mimeType || "application/octet-stream" },
        ),
        language: parseLanguageOption(payload),
        requestId,
      });

      sendJson(response, 200, transcription, { "x-request-id": requestId });
    }).pipe(
      Effect.catch((error) => {
        if (error instanceof ElevenLabsUpstreamError) {
          return Effect.sync(() =>
            sendUpstreamError({ error, requestId, response }),
          );
        }

        return Effect.fail(error);
      }),
    );
  });
}

function transcribeUploadWithGroq({
  groqLimits,
  mediaBytes,
  payload,
  requestId,
  response,
}) {
  return Effect.gen(function* () {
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

    yield* Effect.gen(function* () {
      const transcription = yield* transcribeUploadedMediaBytesWithGroq({
        bytes: mediaBytes.bytes,
        chunkStrategy: getRequestChunkStrategy(payload),
        groqApiKey,
        inputFormatHint: inferUploadedMediaInputFormatHint(mediaBytes),
        ...groqLimits,
        mimeType: mediaBytes.mimeType,
        requestId,
      });

      sendJson(response, 200, transcription, { "x-request-id": requestId });
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          if (error instanceof GroqUpstreamError) {
            sendGroqRefusal({ error, requestId, response });
            return;
          }

          if (isZeroTranscribableChunksError(error)) {
            logStage(
              requestId,
              "Uploaded media bytes transcription downgraded to empty transcript",
              { errorDetails: serializeErrorDetails(error) },
            );
            sendJson(
              response,
              200,
              buildEmptyTranscriptionResponse({ mediaDurationMs: null }),
              { "x-request-id": requestId },
            );
            return;
          }

          return yield* Effect.fail(error);
        }),
      ),
    );
  });
}

export function transcribeUploadedMedia({
  elevenLabsApiKey,
  groqLimits,
  includeSpeakerId,
  mediaBytes,
  payload,
  provider,
  requestId,
  response,
}) {
  return Effect.gen(function* () {
    if (provider === "xai") {
      sendRequestError({
        error:
          "xAI transcription is not supported for uploaded media bytes on the local container endpoint",
        requestId,
        response,
        status: 400,
      });
      return;
    }

    if (provider === "elevenlabs") {
      yield* transcribeUploadWithElevenLabs({
        elevenLabsApiKey,
        includeSpeakerId,
        mediaBytes,
        payload,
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

    yield* transcribeUploadWithGroq({
      groqLimits,
      mediaBytes,
      payload,
      requestId,
      response,
    });
  });
}
