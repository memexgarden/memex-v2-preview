import { Effect, Exit } from "effect";
import { isLikelyHlsUrl } from "./hls-media-playlist.mjs";
import {
  attachContainerRequestLifecycleLogging,
  readJsonBody,
  rejectUnauthorizedSessionRequest,
  sendJson,
  sendMissingAudioStream,
} from "./http-messages.mjs";
import { buildChunkBuffer } from "./session-chunk-audio.mjs";
import { getNextSessionChunk } from "./session-chunk-queue.mjs";
import { startSessionUpload, withAudioSession } from "./session-producer.mjs";
import {
  closeSession,
  getSession,
  getSessionMediaDurationMs,
  returnChunk,
  runInSession,
  waitForSessionWork,
} from "./session-state.mjs";
import { logStage } from "./stage-log.mjs";
import { ENABLE_HLS_DIRECT_SEGMENT_PIPELINE } from "./worker-config.mjs";
import {
  isMissingAudioStreamError,
  serializeErrorDetails,
} from "./worker-errors.mjs";

function answerSessionFailure({
  error,
  message,
  requestId,
  response,
  ...details
}) {
  return Effect.suspend(() => {
    logStage(requestId, message, {
      ...details,
      errorDetails: serializeErrorDetails(error),
    });
    if (!isMissingAudioStreamError(error)) {
      return Effect.fail(error);
    }
    sendMissingAudioStream({ requestId, response });
    return Effect.void;
  });
}

export function handleStartSession({ request, requestId, response }) {
  return Effect.gen(function* () {
    const { method } = request;
    if (rejectUnauthorizedSessionRequest(request, response)) {
      return;
    }
    attachContainerRequestLifecycleLogging({
      method,
      request,
      requestId,
      response,
      route: "/start-session",
    });
    logStage(requestId, "Received container route request", {
      route: "/start-session",
      method,
    });
    const payload = yield* readJsonBody(request);
    const mediaUrl =
      typeof payload?.url === "string"
        ? payload.url.trim()
        : typeof payload?.videoUrl === "string"
          ? payload.videoUrl.trim()
          : null;
    const streamSource = payload?.streamSource === true;
    const sourceType =
      typeof payload?.sourceType === "string" ? payload.sourceType : "unknown";
    const hlsDirectMode =
      ENABLE_HLS_DIRECT_SEGMENT_PIPELINE &&
      !streamSource &&
      isLikelyHlsUrl(mediaUrl);

    if (!streamSource && !mediaUrl) {
      sendJson(response, 400, { error: "Missing url" });
      return;
    }

    const sessionOptions = {
      mediaUrl,
      requestId,
      forceTranscode: payload?.forceTranscode === true,
      deferProducer: streamSource || hlsDirectMode,
      hlsDirectMode,
      mediaDurationMs: payload?.mediaDurationMs,
      sourceType,
      inputFormatHint:
        typeof payload?.inputFormatHint === "string"
          ? payload.inputFormatHint
          : null,
      chunkStrategy: payload?.chunkStrategy,
    };
    yield* withAudioSession(
      sessionOptions,
      (session) =>
        Effect.sync(() =>
          sendJson(response, 200, {
            sessionId: session.sessionId,
            mediaDurationMs: session.mediaDurationMs ?? 0,
            contentType: session.profile.contentType,
          }),
        ),
      // Nobody knows a session whose caller did not get the answer.
      (session, exit) =>
        Exit.isFailure(exit) || response.destroyed
          ? closeSession(session)
          : Effect.void,
    ).pipe(
      Effect.catch((error) =>
        answerSessionFailure({
          error,
          message: "Audio session start failed",
          requestId,
          response,
        }),
      ),
    );
  });
}

function readNextChunk(session) {
  return Effect.gen(function* () {
    const chunk = yield* getNextSessionChunk(session);
    if (!chunk) {
      return null;
    }

    const preparationStartedAt = Date.now();
    const audioBuffer = yield* buildChunkBuffer(session, chunk).pipe(
      Effect.onInterrupt(() => Effect.sync(() => returnChunk(session, chunk))),
    );
    return {
      audioBuffer,
      chunk,
      preparationDurationMs: Date.now() - preparationStartedAt,
    };
  });
}

export function handleNextChunk({ request, requestId, response }) {
  return Effect.gen(function* () {
    if (rejectUnauthorizedSessionRequest(request, response)) {
      return;
    }
    const payload = yield* readJsonBody(request);
    const sessionId =
      typeof payload?.sessionId === "string" ? payload.sessionId.trim() : "";
    const session = getSession(sessionId);

    if (!session) {
      sendJson(response, 404, { error: "Unknown session" });
      return;
    }

    if (session.transcriptionInProgress) {
      sendJson(response, 409, {
        error: "Session transcription already in progress",
        requestId,
      });
      return;
    }

    if (session.hlsDirectMode) {
      sendJson(response, 409, {
        error: "An HLS session gives no single chunks. Use /transcribe-session",
        requestId,
      });
      return;
    }

    session.transcriptionInProgress = true;
    yield* runInSession(session, readNextChunk(session)).pipe(
      Effect.map((nextChunk) => {
        if (!nextChunk) {
          response.writeHead(204, {
            "x-request-id": requestId,
            "x-session-id": sessionId,
          });
          response.end();
          return;
        }

        const { audioBuffer, chunk, preparationDurationMs } = nextChunk;
        response.writeHead(200, {
          "content-type": session.profile.contentType,
          "content-length": String(audioBuffer.length),
          "x-request-id": requestId,
          "x-session-id": sessionId,
          "x-chunk-index": String(chunk.chunkIndex),
          "x-chunk-start-ms": String(chunk.startMs),
          "x-chunk-end-ms": String(chunk.endMs),
          "x-chunk-is-final": String(chunk.isFinalChunk),
          "x-media-duration-ms": String(getSessionMediaDurationMs(session)),
          "x-audio-bytes": String(audioBuffer.length),
          "x-preparation-duration-ms": String(preparationDurationMs),
        });
        response.end(audioBuffer);
      }),
      Effect.catch((error) =>
        answerSessionFailure({
          error,
          message: "Audio next-chunk failed",
          requestId,
          response,
          sessionId,
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          session.transcriptionInProgress = false;
        }),
      ),
    );
  });
}

export function handleUploadSessionSource({ request, requestId, response }) {
  return Effect.gen(function* () {
    const { method } = request;
    if (rejectUnauthorizedSessionRequest(request, response)) {
      return;
    }
    attachContainerRequestLifecycleLogging({
      method,
      request,
      requestId,
      response,
      route: "/upload-session-source",
    });
    logStage(requestId, "Received container route request", {
      route: "/upload-session-source",
      method,
    });
    const sessionId =
      typeof request.headers["x-session-id"] === "string"
        ? request.headers["x-session-id"].trim()
        : "";
    const session = getSession(sessionId);

    if (!session) {
      sendJson(response, 404, { error: "Unknown session" });
      return;
    }

    if (session.producer || session.sourceUpload) {
      sendJson(response, 409, {
        error: "Session source upload already started",
        requestId,
      });
      return;
    }

    const inputFormatHint =
      typeof request.headers["x-source-format-hint"] === "string"
        ? request.headers["x-source-format-hint"].trim()
        : null;
    yield* startSessionUpload(session, {
      inputFormatHint,
      inputStream: request,
    }).pipe(
      Effect.andThen(
        Effect.suspend(() => waitForSessionWork(session.sourceUpload)),
      ),
      Effect.map(() => {
        response.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "x-request-id": requestId,
          "x-session-id": sessionId,
        });
        response.end(JSON.stringify({ ok: true, sessionId }));
      }),
      Effect.catch((error) =>
        answerSessionFailure({
          error,
          message: "Audio source upload failed",
          requestId,
          response,
          sessionId,
        }),
      ),
    );
  });
}

export function handleCloseSession({ request, requestId, response }) {
  return Effect.gen(function* () {
    const { method } = request;
    if (rejectUnauthorizedSessionRequest(request, response)) {
      return;
    }
    attachContainerRequestLifecycleLogging({
      method,
      request,
      requestId,
      response,
      route: "/close-session",
    });
    logStage(requestId, "Received container route request", {
      route: "/close-session",
      method,
    });
    const payload = yield* readJsonBody(request);
    const sessionId =
      typeof payload?.sessionId === "string" ? payload.sessionId.trim() : "";
    const session = getSession(sessionId);

    if (session) {
      yield* closeSession(session);
    }

    sendJson(response, 200, {
      ok: true,
      sessionId,
      requestId,
    });
  });
}
