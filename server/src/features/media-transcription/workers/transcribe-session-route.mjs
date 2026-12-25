import { Effect } from "effect";
import { transcribeHlsSessionWithGroq } from "./hls-session-transcription.mjs";
import {
  attachContainerRequestLifecycleLogging,
  readJsonBody,
  rejectUnauthorizedSessionRequest,
  sendJson,
  sendMissingAudioStream,
} from "./http-messages.mjs";
import {
  closeSession,
  getSession,
  getSessionMediaDurationMs,
} from "./session-state.mjs";
import { transcribeSessionWithGroq } from "./session-transcription.mjs";
import { logStage } from "./stage-log.mjs";
import { parseGroqLimits } from "./transcribe-options.mjs";
import { generateWaveformFromSource } from "./waveform.mjs";
import { buildEmptyTranscriptionResponse } from "./whisper-responses.mjs";
import {
  GroqUpstreamError,
  isMissingAudioStreamError,
  isZeroTranscribableChunksError,
  serializeErrorDetails,
} from "./worker-errors.mjs";
import { attempt } from "./worker-effects.mjs";

function generateSessionWaveform({ requestId, session }) {
  return Effect.gen(function* () {
    if (session.sourceUploadPromise) {
      yield* attempt(() => session.sourceUploadPromise);
    }
    return yield* generateWaveformFromSource({ requestId, session });
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logStage(requestId, "Session waveform generation failed", {
          sessionId: session.sessionId,
          errorDetails: serializeErrorDetails(error),
          message: error instanceof Error ? error.message : String(error),
        });
        return null;
      }),
    ),
  );
}

export function handleTranscribeSession({ request, requestId, response }) {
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
      route: "/transcribe-session",
    });
    logStage(requestId, "Received container route request", {
      route: "/transcribe-session",
      method,
    });
    const payload = yield* attempt(() => readJsonBody(request));
    const sessionId =
      typeof payload?.sessionId === "string" ? payload.sessionId.trim() : "";
    const session = getSession(sessionId);

    if (!session) {
      sendJson(response, 404, { error: "Unknown session" });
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

    const { maxAttempts, maxConcurrency, minConcurrency } =
      parseGroqLimits(request);
    const includeWaveform = payload?.includeWaveform === true;

    if (session.transcriptionInProgress) {
      sendJson(response, 409, {
        error: "Session transcription already in progress",
        requestId,
      });
      return;
    }

    logStage(requestId, "Starting session Groq transcription", {
      sessionId,
      hlsDirectMode: session.hlsDirectMode === true,
      includeWaveform,
      maxConcurrency,
      minConcurrency,
      maxAttempts,
    });

    let waveform = null;
    const transcribe = Effect.gen(function* () {
      const transcriptionStartedAt = Date.now();
      if (includeWaveform) {
        waveform = yield* generateSessionWaveform({ requestId, session });
      }
      const transcriptionParams = {
        groqApiKey,
        maxConcurrency,
        minConcurrency,
        maxAttempts,
        requestId,
        session,
      };
      const transcription =
        session.hlsDirectMode === true
          ? yield* transcribeHlsSessionWithGroq(transcriptionParams)
          : yield* attempt(() =>
              transcribeSessionWithGroq(transcriptionParams),
            );

      if (waveform) {
        transcription.waveform = waveform;
      }

      logStage(requestId, "Completed session Groq transcription", {
        sessionId,
        hlsDirectMode: session.hlsDirectMode === true,
        hasWaveform: Boolean(waveform),
        totalDurationMs: Date.now() - transcriptionStartedAt,
      });

      response.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "x-request-id": requestId,
        "x-session-id": sessionId,
      });
      response.end(JSON.stringify(transcription));
    });
    const answerFailure = (error) =>
      Effect.gen(function* () {
        if (error instanceof GroqUpstreamError) {
          logStage(
            requestId,
            "Groq upstream failure during session transcription",
            {
              sessionId,
              hlsDirectMode: session.hlsDirectMode === true,
              errorDetails: serializeErrorDetails(error),
            },
          );
          response.writeHead(error.status, {
            "content-type": "application/json; charset=utf-8",
            "x-request-id": requestId,
            ...(error.requestId
              ? { "x-groq-request-id": error.requestId }
              : {}),
            ...(error.region ? { "x-groq-region": error.region } : {}),
            ...(error.cfRay ? { "x-groq-cf-ray": error.cfRay } : {}),
          });
          response.end(error.body);
          return;
        }

        if (isMissingAudioStreamError(error)) {
          logStage(
            requestId,
            "Session transcription downgraded to missing audio stream",
            {
              sessionId,
              hlsDirectMode: session.hlsDirectMode === true,
              errorDetails: serializeErrorDetails(error),
            },
          );
          sendMissingAudioStream({ requestId, response });
          return;
        }

        if (isZeroTranscribableChunksError(error)) {
          logStage(
            requestId,
            "Session transcription downgraded to empty transcript",
            {
              sessionId,
              hlsDirectMode: session.hlsDirectMode === true,
              errorDetails: serializeErrorDetails(error),
            },
          );
          sendJson(
            response,
            200,
            buildEmptyTranscriptionResponse({
              mediaDurationMs: getSessionMediaDurationMs(session),
              waveform,
            }),
            {
              "x-request-id": requestId,
              "x-session-id": sessionId,
            },
          );
          return;
        }

        logStage(requestId, "Session transcription failed before response", {
          sessionId,
          hlsDirectMode: session.hlsDirectMode === true,
          errorDetails: serializeErrorDetails(error),
        });
        return yield* Effect.fail(error);
      });

    session.transcriptionInProgress = true;
    yield* transcribe.pipe(
      Effect.catch(answerFailure),
      // The transcription took chunks out of the session, so a stopped one
      // cannot start again.
      Effect.onInterrupt(() =>
        attempt(() => closeSession(session, "transcription stopped")).pipe(
          Effect.ignore,
        ),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          session.transcriptionInProgress = false;
        }),
      ),
    );
  });
}
