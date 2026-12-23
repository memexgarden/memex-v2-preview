import {
  getRuntimeDiagnostics,
  probeFfmpegVersion,
} from "./ffmpeg-process.mjs";
import {
  attachContainerRequestLifecycleLogging,
  readJsonBody,
  rejectUnauthorizedRequest,
  rejectUnauthorizedSessionRequest,
  sendJson,
  sendRequestError,
} from "./http-messages.mjs";
import {
  parseAudioBitrateOption,
  parseChunkedXaiOptions,
  parseLanguageOption,
} from "./transcribe-options.mjs";
import { logStage } from "./stage-log.mjs";

export async function handleFfmpegDiagnostics({
  request,
  requestId,
  response,
}) {
  attachContainerRequestLifecycleLogging({
    method: request.method,
    request,
    requestId,
    response,
    route: "/__diag-ffmpeg",
  });
  if (rejectUnauthorizedRequest({ request, requestId, response })) {
    return;
  }

  const runtime = getRuntimeDiagnostics();
  const probeBins = Array.from(
    new Set([runtime.ffmpegBin, "ffmpeg"].filter(Boolean)),
  );
  const probes = [];
  for (const bin of probeBins) {
    probes.push(await probeFfmpegVersion(bin));
  }

  sendJson(
    response,
    200,
    { requestId, runtime, probes },
    { "x-request-id": requestId },
  );
}

// Reads the media URL and the xAI key, or answers the request and returns null.
async function readXaiDiagnosticRequest({
  message,
  request,
  requestId,
  response,
  route,
}) {
  const { method } = request;
  attachContainerRequestLifecycleLogging({
    method,
    request,
    requestId,
    response,
    route,
  });
  logStage(requestId, message, { method, route });
  if (rejectUnauthorizedRequest({ request, requestId, response })) {
    return null;
  }

  const payload = await readJsonBody(request);
  const mediaUrl = typeof payload?.url === "string" ? payload.url.trim() : "";
  if (!mediaUrl) {
    sendRequestError({
      error: "Missing url",
      requestId,
      response,
      status: 400,
    });
    return null;
  }

  const xaiApiKey = process.env.XAI_API_KEY?.trim() ?? "";
  if (!xaiApiKey) {
    sendRequestError({
      error: "Missing XAI_API_KEY configuration",
      requestId,
      response,
      status: 500,
    });
    return null;
  }

  return { mediaUrl, payload, xaiApiKey };
}

export async function handleXaiFileDiagnostics({
  request,
  requestId,
  response,
  transcribeMp4UrlAudioFileWithXai,
}) {
  const input = await readXaiDiagnosticRequest({
    message: "Received xAI file STT diagnostic request",
    request,
    requestId,
    response,
    route: "/__diag-xai-file-stt",
  });
  if (!input) {
    return;
  }

  const { mediaUrl, payload, xaiApiKey } = input;
  const diagnosticResult = await transcribeMp4UrlAudioFileWithXai({
    audioBitrate: parseAudioBitrateOption(payload),
    diarize: payload?.diarize !== false,
    language: parseLanguageOption(payload),
    mediaUrl,
    requestId,
    xaiApiKey,
  });

  sendJson(
    response,
    diagnosticResult.xai?.status ?? 200,
    { requestId, ...diagnosticResult },
    {
      "x-request-id": requestId,
      ...(diagnosticResult.xai?.upstreamRequestId
        ? { "x-upstream-request-id": diagnosticResult.xai.upstreamRequestId }
        : {}),
    },
  );
}

export async function handleXaiChunkedFileDiagnostics({
  request,
  requestId,
  response,
  transcribeMp4UrlChunkedAudioFileWithXai,
}) {
  const input = await readXaiDiagnosticRequest({
    message: "Received chunked xAI file STT diagnostic request",
    request,
    requestId,
    response,
    route: "/__diag-xai-chunked-file-stt",
  });
  if (!input) {
    return;
  }

  const { mediaUrl, payload, xaiApiKey } = input;
  const diagnosticResult = await transcribeMp4UrlChunkedAudioFileWithXai({
    ...parseChunkedXaiOptions(payload),
    mediaUrl,
    requestId,
    xaiApiKey,
  });

  sendJson(
    response,
    200,
    { requestId, ...diagnosticResult },
    { "x-request-id": requestId },
  );
}

export async function handleGroqDiagnostics({ request, requestId, response }) {
  if (rejectUnauthorizedSessionRequest(request, response)) {
    return;
  }
  const groqApiKey =
    typeof request.headers["x-groq-api-key"] === "string"
      ? request.headers["x-groq-api-key"].trim()
      : "";
  if (!groqApiKey) {
    sendJson(response, 500, {
      error: "Missing x-groq-api-key header",
      requestId,
    });
    return;
  }

  const modelsResponse = await fetch("https://api.groq.com/openai/v1/models", {
    headers: {
      Authorization: `Bearer ${groqApiKey}`,
      Accept: "application/json",
      "User-Agent": "memex-media-transcription-container/1.0",
    },
  });
  const bodySnippet = (await modelsResponse.text())
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);

  sendJson(response, 200, {
    requestId,
    models: {
      status: modelsResponse.status,
      finalUrl: modelsResponse.url,
      requestId: modelsResponse.headers.get("x-request-id"),
      region: modelsResponse.headers.get("x-groq-region"),
      cfRay: modelsResponse.headers.get("cf-ray"),
      server: modelsResponse.headers.get("server"),
      via: modelsResponse.headers.get("via"),
      bodySnippet,
    },
  });
}
