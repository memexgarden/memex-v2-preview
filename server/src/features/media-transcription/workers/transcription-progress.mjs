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
  return async (rpcName, params) => {
    const response = await fetch(`${apiUrl}/api/v1/rest/rpc/${rpcName}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-memex-key": serviceRoleKey,
        authorization: `Bearer ${serviceRoleKey}`,
      },
      body: JSON.stringify(params),
    });
    const body = await response.text();
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${body}`);
    }
  };
}

// Latest transcription attempt per processing request and video, so a retried
// request's writes wait for and replace the earlier attempt's writes.
const transcriptionProgressAttempts = new Map();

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
  const attempt = {
    closed: false,
    superseded: false,
    tail: previousAttempt?.tail ?? Promise.resolve(),
  };
  transcriptionProgressAttempts.set(attemptKey, attempt);

  const enqueue = (rpcName, params) => {
    if (attempt.closed) {
      return;
    }

    attempt.tail = attempt.tail
      .then(async () => {
        if (attempt.superseded) {
          return;
        }

        await callRpc(rpcName, {
          p_request_id: processingRequestId,
          p_media_key: mediaKey,
          ...params,
        });
      })
      .catch((error) => logWriteFailure(rpcName, error));
  };

  enqueue("start_content_processing_transcription", {});

  return {
    // Drops writes from work that outlives the response, such as chunks
    // still in flight after another chunk failed the request.
    close: () => {
      attempt.closed = true;
      void attempt.tail.then(() => {
        if (transcriptionProgressAttempts.get(attemptKey) === attempt) {
          transcriptionProgressAttempts.delete(attemptKey);
        }
      });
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
}
