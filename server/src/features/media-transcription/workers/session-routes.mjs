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
import {
  copyUploadedSourceToSession,
  createAudioSession,
  shouldProduceFromUploadedSourceFile,
  startSessionProducer,
} from "./session-producer.mjs";
import {
  closeSession,
  getSession,
  getSessionMediaDurationMs,
} from "./session-state.mjs";
import { logStage } from "./stage-log.mjs";
import { ENABLE_HLS_DIRECT_SEGMENT_PIPELINE } from "./worker-config.mjs";
import {
  isMissingAudioStreamError,
  serializeErrorDetails,
} from "./worker-errors.mjs";

export async function handleStartSession({ request, requestId, response }) {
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
  const payload = await readJsonBody(request);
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

  try {
    const session = await createAudioSession({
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
    });

    sendJson(response, 200, {
      sessionId: session.sessionId,
      mediaDurationMs: session.mediaDurationMs ?? 0,
      contentType: session.profile.contentType,
    });
  } catch (error) {
    const errorMessage =
      error instanceof Error
        ? error.message
        : "Unknown audio session start failure";
    logStage(requestId, "Audio session start failed", {
      errorMessage,
      errorDetails: serializeErrorDetails(error),
    });

    if (isMissingAudioStreamError(error)) {
      sendMissingAudioStream({ requestId, response });
      return;
    }

    throw error;
  }
}

export async function handleNextChunk({ request, requestId, response }) {
  if (rejectUnauthorizedSessionRequest(request, response)) {
    return;
  }
  const payload = await readJsonBody(request);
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

  session.transcriptionInProgress = true;
  try {
    const chunk = await getNextSessionChunk(session);
    if (!chunk) {
      response.writeHead(204, {
        "x-request-id": requestId,
        "x-session-id": sessionId,
      });
      response.end();
      return;
    }

    const preparationStartedAt = Date.now();
    const audioBuffer = await buildChunkBuffer(session, chunk);
    const preparationDurationMs = Date.now() - preparationStartedAt;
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
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown audio chunk failure";
    logStage(requestId, "Audio next-chunk failed", {
      sessionId,
      errorMessage,
      errorDetails: serializeErrorDetails(error),
    });

    if (isMissingAudioStreamError(error)) {
      sendMissingAudioStream({ requestId, response });
      return;
    }

    throw error;
  } finally {
    session.transcriptionInProgress = false;
  }
}

export async function handleUploadSessionSource({
  request,
  requestId,
  response,
}) {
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

  if (session.producer || session.sourceUploadPromise) {
    sendJson(response, 409, {
      error: "Session source upload already started",
      requestId,
    });
    return;
  }

  try {
    const inputFormatHint =
      typeof request.headers["x-source-format-hint"] === "string"
        ? request.headers["x-source-format-hint"].trim()
        : null;
    if (shouldProduceFromUploadedSourceFile(inputFormatHint)) {
      session.sourceUploadPromise = copyUploadedSourceToSession(
        session,
        request,
      );
      await session.sourceUploadPromise;
      session.mediaUrl = session.sourceCopyPath;
      startSessionProducer(session);
    } else {
      startSessionProducer(session, request, {
        inputFormatHint,
      });
      await session.sourceUploadPromise;
    }

    response.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "x-request-id": requestId,
      "x-session-id": sessionId,
    });
    response.end(
      JSON.stringify({
        ok: true,
        sessionId,
      }),
    );
  } catch (error) {
    const errorMessage =
      error instanceof Error
        ? error.message
        : "Unknown audio source upload failure";
    logStage(requestId, "Audio source upload failed", {
      sessionId,
      errorMessage,
      errorDetails: serializeErrorDetails(error),
    });
    if (isMissingAudioStreamError(error)) {
      sendMissingAudioStream({ requestId, response });
      return;
    }
    throw error;
  }
}

export async function handleCloseSession({ request, requestId, response }) {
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
  const payload = await readJsonBody(request);
  const sessionId =
    typeof payload?.sessionId === "string" ? payload.sessionId.trim() : "";
  const session = getSession(sessionId);

  if (session) {
    await closeSession(
      session,
      typeof payload?.reason === "string" ? payload.reason : "closed",
    );
  }

  sendJson(response, 200, {
    ok: true,
    sessionId,
    requestId,
  });
}
