import { Effect } from "effect";
import {
  attachContainerRequestLifecycleLogging,
  readJsonBody,
  rejectUnauthorizedRequest,
  sendRequestError,
} from "./http-messages.mjs";
import {
  getMediaBytesPayload,
  resolvePublicTranscriptionProvider,
} from "./request-values.mjs";
import { logStage } from "./stage-log.mjs";
import { replayTranscriptionFixture } from "./transcribe-fixture-route.mjs";
import { parseGroqLimits } from "./transcribe-options.mjs";
import { transcribeUploadedMedia } from "./transcribe-upload-route.mjs";
import { transcribeRemoteMedia } from "./transcribe-url-route.mjs";
import { parsePublicTranscriptionTestMode } from "./transcription-fixtures.mjs";
import { createTranscriptionProgressReporter } from "./transcription-progress.mjs";
import { attempt } from "./worker-effects.mjs";

export function handleTranscribe({
  loadFixtureChunkResponses,
  logger,
  probeFixtureAudio,
  request,
  requestId,
  resolveFixture,
  response,
  transcribeMediaUrlDirect,
  transcribeMp4UrlChunkedAudioFileWithXai,
}) {
  return Effect.gen(function* () {
    const route = "/transcribe";
    const { method } = request;
    attachContainerRequestLifecycleLogging({
      method,
      request,
      requestId,
      response,
      route,
    });
    logStage(requestId, "Received public transcription API request", {
      method,
      route,
    });
    if (rejectUnauthorizedRequest({ request, requestId, response })) {
      return;
    }

    const payload = yield* attempt(() => readJsonBody(request));
    const testMode = parsePublicTranscriptionTestMode(payload?.testMode);
    const mediaUrl = typeof payload?.url === "string" ? payload.url.trim() : "";
    const mediaBytes = getMediaBytesPayload(payload);
    if (
      !mediaUrl &&
      !mediaBytes &&
      !(testMode?.enabled && testMode.fixtureId)
    ) {
      sendRequestError({
        error: "Missing url or mediaBase64",
        requestId,
        response,
        status: 400,
      });
      return;
    }

    const groqLimits = parseGroqLimits(request);
    if (testMode?.enabled) {
      yield* replayTranscriptionFixture({
        groqLimits,
        loadFixtureChunkResponses,
        mediaUrl,
        probeFixtureAudio,
        requestId,
        resolveFixture,
        response,
        testMode,
        transcribeMediaUrlDirect,
      });
      return;
    }

    const includeSpeakerId =
      payload?.speakerId === true || payload?.includeSpeakerId === true;
    const elevenLabsApiKey =
      (typeof payload?.elevenLabsApiKey === "string"
        ? payload.elevenLabsApiKey.trim()
        : "") ||
      process.env.ELEVENLABS_API_KEY?.trim() ||
      "";
    const providerSelection = resolvePublicTranscriptionProvider(
      payload,
      includeSpeakerId,
    );
    if (providerSelection.error) {
      sendRequestError({
        error: providerSelection.error,
        requestId,
        response,
        status: 400,
      });
      return;
    }

    const { provider } = providerSelection;
    if (mediaBytes) {
      yield* transcribeUploadedMedia({
        elevenLabsApiKey,
        groqLimits,
        includeSpeakerId,
        mediaBytes,
        payload,
        provider,
        requestId,
        response,
      });
      return;
    }

    const progressReporter = yield* createTranscriptionProgressReporter({
      progress: payload?.progress,
      requestId,
    });
    if (progressReporter) {
      response.once("close", progressReporter.close);
    }
    yield* transcribeRemoteMedia({
      elevenLabsApiKey,
      groqLimits,
      includeSpeakerId,
      logger,
      mediaUrl,
      payload,
      progressHooks: progressReporter?.hooks ?? {},
      provider,
      requestId,
      response,
      transcribeMediaUrlDirect,
      transcribeMp4UrlChunkedAudioFileWithXai,
    });
  });
}
