import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import http from "node:http";
import {
  handleFfmpegDiagnostics,
  handleGroqDiagnostics,
  handleXaiChunkedFileDiagnostics,
  handleXaiFileDiagnostics,
} from "./diagnostic-routes.mjs";
import { resolveFfmpegBin } from "./ffmpeg-process.mjs";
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
import {
  handleCloseSession,
  handleNextChunk,
  handleStartSession,
  handleUploadSessionSource,
} from "./session-routes.mjs";
import { runLoggedStep } from "./stage-log.mjs";
import { handleTranscribe } from "./transcribe-route.mjs";
import { handleTranscribeSession } from "./transcribe-session-route.mjs";
import {
  loadMediaTranscriptionFixtureChunkResponses,
  resolveMediaTranscriptionFixture,
} from "./transcription-fixtures.mjs";
import {
  createStageError,
  normalizeErrorBodySnippet,
} from "./worker-errors.mjs";
import { transcribeMp4UrlChunkedAudioFileWithXai } from "./xai-chunked-transcription.mjs";
import { transcribeMp4UrlAudioFileWithXai } from "./xai-file-transcription.mjs";

const PORT = Number.parseInt(process.env.PORT ?? "8080", 10);

export async function ensureFfmpegAvailable(requestId = "startup") {
  await runLoggedStep({
    requestId,
    step: "ffmpeg-availability-check",
    operation: async () => {
      await new Promise((resolve, reject) => {
        const ffmpegBin = resolveFfmpegBin();
        const probe = spawn(ffmpegBin, ["-version"], {
          stdio: ["ignore", "pipe", "pipe"],
        });

        let stdout = "";
        let stderr = "";
        probe.stdout.on("data", (chunk) => {
          stdout += String(chunk);
        });
        probe.stderr.on("data", (chunk) => {
          stderr += String(chunk);
        });
        probe.on("error", (error) => {
          reject(
            createStageError("ffmpeg-availability-check", error, {
              ffmpegBin,
            }),
          );
        });
        probe.on("close", (code, signal) => {
          if (code !== 0) {
            reject(
              new Error(
                `ffmpeg -version exited with code ${code}, signal ${signal}: ${normalizeErrorBodySnippet(stderr || stdout)}`,
              ),
            );
            return;
          }
          resolve(undefined);
        });
      });
    },
  });
}

export function createServer(options = {}) {
  return http.createServer(createTranscriptionRequestHandler(options));
}

// The POST routes by path. The options can replace the work behind a route.
function createPostRoutes(options) {
  const transcribeInXaiChunks =
    options.transcribeMp4UrlChunkedAudioFileWithXai ??
    transcribeMp4UrlChunkedAudioFileWithXai;

  return new Map([
    ["/__diag-ffmpeg", handleFfmpegDiagnostics],
    [
      "/convert-remote-image-to-webp",
      (exchange) =>
        handleRemoteImageConversion({
          ...exchange,
          convertRemoteImageToWebpAndUpload:
            options.convertRemoteImageToWebpAndUpload ??
            convertRemoteImageToWebpAndUpload,
        }),
    ],
    [
      "/convert-image-to-webp",
      (exchange) =>
        handleImageConversion({
          ...exchange,
          convertImageBufferToWebp:
            options.convertImageBufferToWebp ?? convertImageBufferToWebp,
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
          probeFixtureAudio:
            options.probeMediaTranscriptionFixtureAudio ??
            probeMediaTranscriptionFixtureAudio,
          resolveFixture:
            options.resolveMediaTranscriptionFixture ??
            resolveMediaTranscriptionFixture,
          transcribeMediaUrlDirect:
            options.transcribeMediaUrlDirect ?? transcribeMediaUrlDirect,
          transcribeMp4UrlChunkedAudioFileWithXai: transcribeInXaiChunks,
        }),
    ],
    [
      "/__diag-xai-file-stt",
      (exchange) =>
        handleXaiFileDiagnostics({
          ...exchange,
          transcribeMp4UrlAudioFileWithXai:
            options.transcribeMp4UrlAudioFileWithXai ??
            transcribeMp4UrlAudioFileWithXai,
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
    ["/start-session", handleStartSession],
    ["/next-chunk", handleNextChunk],
    ["/upload-session-source", handleUploadSessionSource],
    ["/transcribe-session", handleTranscribeSession],
    ["/close-session", handleCloseSession],
  ]);
}

export function createTranscriptionRequestHandler(options = {}) {
  const postRoutes = createPostRoutes(options);

  return async (
    request,
    response,
    requestUrl,
    requestId = request.headers["x-request-id"] || randomUUID(),
  ) => {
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
      await handlePost({ request, requestId, response, url });
    } catch (error) {
      void options.reportRequestError?.({
        error,
        requestId: String(requestId),
      });
      sendJson(response, 500, {
        error: "Media transcription request failed",
        requestId,
      });
    }
  };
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
  await startServer(PORT, {
    reportRequestError({ error, requestId }) {
      console.error("Media transcription request failed", {
        requestId,
        error,
      });
    },
  });
}
