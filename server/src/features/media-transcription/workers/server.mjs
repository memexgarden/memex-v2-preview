import { randomUUID } from "node:crypto";
import http from "node:http";
import { runBoundaryEffect } from "./boundary-effect.mjs";
import {
  handleFfmpegDiagnostics,
  handleGroqDiagnostics,
  handleXaiChunkedFileDiagnostics,
  handleXaiFileDiagnostics,
} from "./diagnostic-routes.mjs";
import { checkFfmpegAvailable } from "./ffmpeg-process.mjs";
import { probeMediaTranscriptionFixtureAudio } from "./fixture-audio-probe.mjs";
import { corsHeadersForRequest, sendJson } from "./http-messages.mjs";
import {
  convertImageBufferToWebp,
  convertRemoteImageToWebpAndUpload,
} from "./image-conversion.mjs";
import {
  handleImageConversion,
  handleRemoteImageConversion,
} from "./image-routes.mjs";
import { transcribeMediaUrlDirect } from "./media-url-transcription.mjs";
import { createRequestLifetimes } from "./request-lifetimes.mjs";
import {
  handleCloseSession,
  handleNextChunk,
  handleStartSession,
  handleUploadSessionSource,
} from "./session-routes.mjs";
import { handleTranscribe } from "./transcribe-route.mjs";
import { handleTranscribeSession } from "./transcribe-session-route.mjs";
import {
  loadMediaTranscriptionFixtureChunkResponses,
  resolveMediaTranscriptionFixture,
} from "./transcription-fixtures.mjs";
import { attempt } from "./worker-effects.mjs";
import { transcribeMp4UrlChunkedAudioFileWithXai } from "./xai-chunked-transcription.mjs";
import { transcribeMp4UrlAudioFileWithXai } from "./xai-file-transcription.mjs";

const PORT = Number.parseInt(process.env.PORT ?? "8080", 10);

export function ensureFfmpegAvailable() {
  return runBoundaryEffect(checkFfmpegAvailable());
}

/** An HTTP server. `stopWork` ends the work behind it, not the server. */
export function createServer(options = {}) {
  const handleRequest = createTranscriptionRequestHandler(options);
  return Object.assign(http.createServer(handleRequest), {
    stopWork: handleRequest.stop,
  });
}

const replaceWork = (injected, work) =>
  injected ? (params) => attempt(() => injected(params)) : work;

// The POST routes by path. The options can replace the work behind a route.
function createPostRoutes(options) {
  const transcribeInXaiChunks = replaceWork(
    options.transcribeMp4UrlChunkedAudioFileWithXai,
    transcribeMp4UrlChunkedAudioFileWithXai,
  );

  return new Map([
    ["/__diag-ffmpeg", handleFfmpegDiagnostics],
    [
      "/convert-remote-image-to-webp",
      (exchange) =>
        handleRemoteImageConversion({
          ...exchange,
          convertRemoteImageToWebpAndUpload: replaceWork(
            options.convertRemoteImageToWebpAndUpload,
            convertRemoteImageToWebpAndUpload,
          ),
        }),
    ],
    [
      "/convert-image-to-webp",
      (exchange) =>
        handleImageConversion({
          ...exchange,
          convertImageBufferToWebp: replaceWork(
            options.convertImageBufferToWebp,
            convertImageBufferToWebp,
          ),
        }),
    ],
    [
      "/transcribe",
      (exchange) =>
        handleTranscribe({
          ...exchange,
          loadFixtureChunkResponses:
            options.loadMediaTranscriptionFixtureChunkResponses ??
            loadMediaTranscriptionFixtureChunkResponses,
          logger: options.logger ?? null,
          probeFixtureAudio: replaceWork(
            options.probeMediaTranscriptionFixtureAudio,
            probeMediaTranscriptionFixtureAudio,
          ),
          resolveFixture:
            options.resolveMediaTranscriptionFixture ??
            resolveMediaTranscriptionFixture,
          transcribeMediaUrlDirect: replaceWork(
            options.transcribeMediaUrlDirect,
            transcribeMediaUrlDirect,
          ),
          transcribeMp4UrlChunkedAudioFileWithXai: transcribeInXaiChunks,
        }),
    ],
    [
      "/__diag-xai-file-stt",
      (exchange) =>
        handleXaiFileDiagnostics({
          ...exchange,
          transcribeMp4UrlAudioFileWithXai: replaceWork(
            options.transcribeMp4UrlAudioFileWithXai,
            transcribeMp4UrlAudioFileWithXai,
          ),
        }),
    ],
    [
      "/__diag-xai-chunked-file-stt",
      (exchange) =>
        handleXaiChunkedFileDiagnostics({
          ...exchange,
          transcribeMp4UrlChunkedAudioFileWithXai: transcribeInXaiChunks,
        }),
    ],
    ["/__diag-groq-probe", handleGroqDiagnostics],
    [
      "/start-session",
      (exchange) => attempt(() => handleStartSession(exchange)),
    ],
    ["/next-chunk", (exchange) => attempt(() => handleNextChunk(exchange))],
    [
      "/upload-session-source",
      (exchange) => attempt(() => handleUploadSessionSource(exchange)),
    ],
    ["/transcribe-session", handleTranscribeSession],
    [
      "/close-session",
      (exchange) => attempt(() => handleCloseSession(exchange)),
    ],
  ]);
}

export function createTranscriptionRequestHandler(options = {}) {
  const postRoutes = createPostRoutes(options);
  const requests = createRequestLifetimes();

  const handleRequest = async (
    request,
    response,
    requestUrl,
    requestId = request.headers["x-request-id"] || randomUUID(),
  ) => {
    const reportFailure = (error) => {
      void options.reportRequestError?.({
        error,
        requestId: String(requestId),
      });
      sendJson(response, 500, {
        error: "Media transcription request failed",
        requestId,
      });
    };

    try {
      const method = request.method ?? "GET";
      const url =
        requestUrl ??
        new URL(request.url ?? "/", `http://${request.headers.host}`);

      if (method === "OPTIONS") {
        response.writeHead(204, corsHeadersForRequest(request));
        response.end();
        return;
      }

      if (method === "GET" && url.pathname === "/ping") {
        sendJson(response, 200, { ok: true });
        return;
      }

      const handlePost =
        method === "POST" ? postRoutes.get(url.pathname) : undefined;
      if (!handlePost) {
        sendJson(response, 404, { error: "Not found" });
        return;
      }
      await requests.run({
        onFailure: reportFailure,
        requestId,
        response,
        work: handlePost({ request, requestId, response, url }),
      });
    } catch (error) {
      reportFailure(error);
    }
  };

  return Object.assign(handleRequest, { stop: requests.stop });
}

export async function startServer(port = PORT, options = {}) {
  await ensureFfmpegAvailable();
  const server = createServer(options);
  await new Promise((resolve, reject) => {
    const handleError = (error) => {
      server.off("listening", handleListening);
      reject(error);
    };
    const handleListening = () => {
      server.off("error", handleError);
      resolve(undefined);
    };

    server.once("error", handleError);
    server.listen(port, handleListening);
  });
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href
) {
  const server = await startServer(PORT, {
    reportRequestError({ error, requestId }) {
      console.error("Media transcription request failed", {
        requestId,
        error,
      });
    },
  });

  const stop = () => {
    server.close();
    void server.stopWork().then(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
