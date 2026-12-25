import { Effect, Fiber, Queue, Stream } from "effect";
import { attempt, fetchResponse } from "./worker-effects.mjs";

function getRequiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw Object.assign(new Error(`Missing ${name} configuration`), {
      statusCode: 500,
    });
  }
  return value;
}

// The transcription runtime sends progress updates through the Memex REST API.
function createAdminRpcCaller() {
  const apiUrl = getRequiredEnv("MEMEX_API_URL").replace(/\/+$/g, "");
  const serviceRoleKey = getRequiredEnv("MEMEX_SERVICE_ROLE_KEY");
  return (rpcName, params) =>
    Effect.gen(function* () {
      const response = yield* fetchResponse(
        `${apiUrl}/api/v1/rest/rpc/${rpcName}`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-memex-key": serviceRoleKey,
            authorization: `Bearer ${serviceRoleKey}`,
          },
          body: JSON.stringify(params),
        },
      );
      const body = yield* attempt(() => response.text());
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(`HTTP ${response.status}: ${body}`),
        );
      }
    }).pipe(Effect.scoped);
}

// Latest transcription attempt per processing request and video, so a retried
// request's writes wait for and replace the earlier attempt's writes.
const transcriptionProgressAttempts = new Map();
// The writes outlive the response of their request, until the server stops.
const progressWriters = new Set();

export const stopTranscriptionProgress = Effect.suspend(() =>
  Fiber.interruptAll([...progressWriters]),
);

function toTranscriptionProgressMs(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null;
}

function toTranscriptionProgressSegments(segments) {
  return (Array.isArray(segments) ? segments : []).map((segment) => ({
    start: segment.start,
    end: segment.end,
    text: segment.text,
  }));
}

// Reports live transcription progress for one video of a content processing
// request. Writes are a side channel: they run one at a time in call order,
// never throw, and never block the transcription that triggers them.
export function createTranscriptionProgressReporter({ progress, requestId }) {
  return Effect.gen(function* () {
    const processingRequestId =
      typeof progress?.processingRequestId === "string"
        ? progress.processingRequestId.trim()
        : "";
    const mediaKey =
      typeof progress?.mediaKey === "string" ? progress.mediaKey.trim() : "";
    if (!processingRequestId || !mediaKey) {
      return null;
    }

    const logWriteFailure = (rpcName, error) => {
      console.warn(
        JSON.stringify({
          event: "transcription_progress_write_failed",
          requestId,
          processingRequestId,
          mediaKey,
          rpcName,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    };

    let callRpc;
    try {
      callRpc = createAdminRpcCaller();
    } catch (error) {
      logWriteFailure("create-client", error);
      return null;
    }

    const attemptKey = `${processingRequestId}:${mediaKey}`;
    const previousAttempt = transcriptionProgressAttempts.get(attemptKey);
    if (previousAttempt) {
      previousAttempt.superseded = true;
    }
    const writes = yield* Queue.unbounded();
    const currentAttempt = { superseded: false, writer: null };
    transcriptionProgressAttempts.set(attemptKey, currentAttempt);

    const write = ({ params, rpcName }) =>
      Effect.suspend(() =>
        currentAttempt.superseded
          ? Effect.void
          : callRpc(rpcName, {
              p_request_id: processingRequestId,
              p_media_key: mediaKey,
              ...params,
            }),
      ).pipe(
        Effect.catch((error) =>
          Effect.sync(() => logWriteFailure(rpcName, error)),
        ),
      );
    const writer = yield* Effect.gen(function* () {
      if (previousAttempt) yield* Fiber.await(previousAttempt.writer);
      yield* Stream.fromQueue(writes).pipe(Stream.runForEach(write));
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          progressWriters.delete(writer);
          if (
            transcriptionProgressAttempts.get(attemptKey) === currentAttempt
          ) {
            transcriptionProgressAttempts.delete(attemptKey);
          }
        }),
      ),
      Effect.forkDetach,
    );
    currentAttempt.writer = writer;
    progressWriters.add(writer);

    const enqueue = (rpcName, params) => {
      Queue.offerUnsafe(writes, { params, rpcName });
    };

    enqueue("start_content_processing_transcription", {});

    return {
      // Drops writes from work that outlives the response, such as chunks
      // still in flight after another chunk failed the request.
      close: () => {
        Queue.endUnsafe(writes);
      },
      hooks: {
        onChunkPlan: ({ chunkCount = null, mediaDurationMs = null }) =>
          enqueue("update_content_processing_transcription_progress", {
            p_stage: "transcribing",
            p_total_chunks: chunkCount,
            p_media_duration_ms: toTranscriptionProgressMs(mediaDurationMs),
          }),
        onSpeakerReconciliationStart: () =>
          enqueue("update_content_processing_transcription_progress", {
            p_stage: "identifying-speakers",
            p_total_chunks: null,
            p_media_duration_ms: null,
          }),
        onChunkTranscription: ({ chunkIndex, endMs, segments, startMs }) =>
          enqueue("record_content_processing_transcript_chunk", {
            p_chunk_index: chunkIndex,
            p_start_ms: toTranscriptionProgressMs(startMs) ?? 0,
            p_end_ms: toTranscriptionProgressMs(endMs),
            p_segments: toTranscriptionProgressSegments(segments),
          }),
      },
    };
  });
}
