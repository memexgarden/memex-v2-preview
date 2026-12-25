import { finished } from "node:stream/promises";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { logStage, runLoggedStep } from "./stage-log.mjs";
import {
  getReadySegmentCount,
  getSegmentOutputArgs,
  selectAudioProfile,
  usesFragmentedMp4Segments,
} from "./session-segments.mjs";
import {
  attachLineHandler,
  normalizeInputStream,
  parseProgressTimeMs,
  parseSilenceBoundaryMs,
  resolveFfmpegBin,
} from "./ffmpeg-process.mjs";
import { runBoundaryEffect } from "./boundary-effect.mjs";
import {
  handleSessionError,
  runSessionStep,
  sessions,
} from "./session-state.mjs";
import { attempt } from "./worker-effects.mjs";
import {
  FMP4_INIT_SEGMENT_FILE_NAME,
  LOCAL_MEDIA_INPUT_ARGS,
  SEGMENT_DURATION_MS,
  SILENCE_MIN_DURATION_SECONDS,
  SILENCE_THRESHOLD_DB,
} from "./worker-config.mjs";
import { normalizeErrorBodySnippet } from "./worker-errors.mjs";
import {
  addUniqueSilenceBoundary,
  hydrateSessionDurationFromSegmentList,
  maybeQueueChunks,
} from "./session-chunk-queue.mjs";
import { downloadRemoteMediaToFile } from "./remote-destination.mjs";
import { normalizeChunkStrategy } from "./chunk-strategy.mjs";

const SESSION_PRODUCER_STALL_WARNING_MS = 30 * 1000;
const MAX_SESSION_PRODUCER_STDERR_SNIPPET_CHARS = 2_000;
const INPUT_FORMAT_HINT_DEMUXERS = new Map([
  ["aac", "aac"],
  ["audio/aac", "aac"],
  ["audio/mp3", "mp3"],
  ["audio/mp4", "mp4"],
  ["audio/mpeg", "mp3"],
  ["audio/ogg", "ogg"],
  ["audio/wav", "wav"],
  ["audio/webm", "matroska"],
  ["audio/x-wav", "wav"],
  ["flac", "flac"],
  ["m4a", "m4a"],
  ["m4v", "mp4"],
  ["matroska", "matroska"],
  ["mov", "mov"],
  ["mp3", "mp3"],
  ["mp4", "mp4"],
  ["ogg", "ogg"],
  ["video/mp4", "mp4"],
  ["video/webm", "matroska"],
  ["wav", "wav"],
  ["webm", "matroska"],
]);

function appendSessionProducerStderrSnippet(session, line) {
  const normalizedLine = String(line ?? "").trim();
  if (normalizedLine.length === 0) {
    return;
  }

  const combined =
    session.producerStderrSnippet?.length > 0
      ? `${session.producerStderrSnippet}\n${normalizedLine}`
      : normalizedLine;
  session.producerStderrSnippet = combined.slice(
    -MAX_SESSION_PRODUCER_STDERR_SNIPPET_CHARS,
  );
}

function maybeLogFirstAudioBytes(session) {
  if (session.didLogFirstAudioBytes || session.availableUntilMs <= 0) {
    return;
  }

  session.didLogFirstAudioBytes = true;
  logStage(session.requestId, "First audio bytes available", {
    availableUntilMs: session.availableUntilMs,
    readySegmentCount: getReadySegmentCount(session),
  });
}

async function consumeProducerInputStream(session, inputStream) {
  let sourceCopyStream = null;
  try {
    const normalizedInputStream = normalizeInputStream(inputStream);
    if (!normalizedInputStream) {
      session.producer.stdin.end();
      return;
    }

    logStage(session.requestId, "Session source stream upload started", {
      sessionId: session.sessionId,
    });
    sourceCopyStream = createWriteStream(session.sourceCopyPath);
    for await (const chunk of normalizedInputStream) {
      if (!session.producer.stdin.write(chunk)) {
        await once(session.producer.stdin, "drain");
      }
      if (!sourceCopyStream.write(chunk)) {
        await once(sourceCopyStream, "drain");
      }
    }
    session.producer.stdin.end();
    sourceCopyStream.end();
    await Promise.all([
      finished(session.producer.stdin, {
        cleanup: true,
        readable: false,
      }),
      once(sourceCopyStream, "finish"),
    ]);
    logStage(session.requestId, "Session source stream upload completed", {
      sessionId: session.sessionId,
    });
  } catch (error) {
    sourceCopyStream?.destroy();
    if (!session.isClosed) {
      handleSessionError(session, error);
      session.producer?.kill("SIGKILL");
    }
    throw error;
  }
}

export async function copyUploadedSourceToSession(session, inputStream) {
  let sourceCopyStream = null;
  try {
    const normalizedInputStream = normalizeInputStream(inputStream);
    if (!normalizedInputStream) {
      return;
    }

    logStage(session.requestId, "Session source file copy started", {
      sessionId: session.sessionId,
    });
    sourceCopyStream = createWriteStream(session.sourceCopyPath);
    for await (const chunk of normalizedInputStream) {
      if (!sourceCopyStream.write(chunk)) {
        await once(sourceCopyStream, "drain");
      }
    }
    sourceCopyStream.end();
    await once(sourceCopyStream, "finish");
    logStage(session.requestId, "Session source file copy completed", {
      sessionId: session.sessionId,
    });
  } catch (error) {
    sourceCopyStream?.destroy();
    if (!session.isClosed) {
      handleSessionError(session, error);
    }
    throw error;
  }
}

export function shouldProduceFromUploadedSourceFile(inputFormatHint) {
  const normalized = String(inputFormatHint ?? "")
    .trim()
    .toLowerCase();
  return ["m4a", "mp4", "mov", "m4v", "audio/mp4", "video/mp4"].includes(
    normalized,
  );
}

function resolveInputDemuxer(inputFormatHint) {
  const normalized = String(inputFormatHint ?? "")
    .trim()
    .toLowerCase();
  return INPUT_FORMAT_HINT_DEMUXERS.get(normalized) ?? null;
}

function buildProducerInputArgs(inputStream, inputFormatHint, mediaUrl) {
  if (inputStream == null) {
    return [...LOCAL_MEDIA_INPUT_ARGS, "-i", mediaUrl];
  }

  const demuxer = resolveInputDemuxer(inputFormatHint);
  return [
    ...LOCAL_MEDIA_INPUT_ARGS,
    ...(demuxer ? ["-f", demuxer] : []),
    "-i",
    "pipe:0",
  ];
}

export function startSessionProducer(
  session,
  inputStream = null,
  options = {},
) {
  if (session.isClosed) {
    throw new Error("Audio session is closed");
  }

  const inputArgs = buildProducerInputArgs(
    inputStream,
    options.inputFormatHint ?? session.inputFormatHint,
    session.mediaUrl,
  );
  const producer = spawn(
    resolveFfmpegBin(),
    [
      "-hide_banner",
      "-nostdin",
      "-loglevel",
      "info",
      "-progress",
      "pipe:3",
      ...inputArgs,
      // Use the first audio stream for both segment output and silence
      // detection in this producer.
      "-map",
      "0:a:0",
      ...getSegmentOutputArgs(session),
      "-map",
      "0:a:0",
      "-af",
      `silencedetect=n=${SILENCE_THRESHOLD_DB}dB:d=${SILENCE_MIN_DURATION_SECONDS}`,
      "-f",
      "null",
      "-",
    ],
    {
      stdio: ["pipe", "ignore", "pipe", "pipe"],
    },
  );

  session.producer = producer;
  session.producerEnded = new Promise((resolve) => {
    producer.once("close", resolve);
    // A process that did not start has no end to wait for.
    if (producer.pid === undefined) producer.once("error", resolve);
  });
  session.producerStartedAt = Date.now();
  session.lastProducerProgressAt = session.producerStartedAt;
  session.producerWatchdogInterval = setInterval(() => {
    if (session.isClosed || session.producerFinished) {
      clearInterval(session.producerWatchdogInterval);
      session.producerWatchdogInterval = null;
      return;
    }

    const lastProgressAt =
      session.lastProducerProgressAt ?? session.producerStartedAt;
    const stalledForMs = Date.now() - lastProgressAt;
    if (stalledForMs < SESSION_PRODUCER_STALL_WARNING_MS) {
      return;
    }

    logStage(
      session.requestId,
      session.availableUntilMs > 0
        ? "Session producer progress appears stalled"
        : "Session producer has not produced audio yet",
      {
        sessionId: session.sessionId,
        sourceType: inputStream == null ? "url" : "stream",
        availableUntilMs: session.availableUntilMs,
        stalledForMs,
        stderrSnippet:
          session.producerStderrSnippet?.trim().length > 0
            ? normalizeErrorBodySnippet(session.producerStderrSnippet)
            : null,
      },
    );
  }, SESSION_PRODUCER_STALL_WARNING_MS);

  logStage(session.requestId, "Started session producer", {
    mediaUrl: inputStream == null ? session.mediaUrl : null,
    contentType: session.profile.contentType,
    mode: session.profile.mode,
    inputFormatHint: options.inputFormatHint ?? session.inputFormatHint,
    sourceType: inputStream == null ? "url" : "stream",
    sourceDescriptorType: session.sourceType,
    segmentDurationMs: SEGMENT_DURATION_MS,
    chunkStrategy: session.chunkStrategy,
  });

  producer.stdin.on("error", (error) => {
    handleSessionError(session, error);
  });

  if (inputStream == null) {
    producer.stdin.end();
  } else {
    session.sourceUploadPromise = consumeProducerInputStream(
      session,
      inputStream,
    );
    void session.sourceUploadPromise.catch((error) => {
      handleSessionError(session, error);
    });
  }

  attachLineHandler(producer.stderr, (line) => {
    appendSessionProducerStderrSnippet(session, line);
    const boundaryMs = parseSilenceBoundaryMs(line);
    if (boundaryMs != null) {
      addUniqueSilenceBoundary(session, boundaryMs);
      maybeQueueChunks(session);
    }
  });

  attachLineHandler(producer.stdio[3], (line) => {
    const separatorIndex = line.indexOf("=");
    if (separatorIndex === -1) {
      return;
    }

    const key = line.slice(0, separatorIndex);
    const value = line.slice(separatorIndex + 1);

    if (key === "out_time") {
      const progressMs = parseProgressTimeMs(value);
      if (progressMs != null && progressMs > session.availableUntilMs) {
        session.lastProducerProgressAt = Date.now();
        session.availableUntilMs = progressMs;
        maybeLogFirstAudioBytes(session);
        maybeQueueChunks(session);
      }
      return;
    }

    if (key === "progress" && value === "end") {
      session.availableUntilMs = Math.max(
        session.availableUntilMs,
        session.mediaDurationMs ?? 0,
      );
      maybeQueueChunks(session);
    }
  });

  producer.on("error", (error) => {
    handleSessionError(session, error);
  });

  producer.on("close", (code) => {
    void (async () => {
      session.producerFinished = true;
      if (session.producerWatchdogInterval) {
        clearInterval(session.producerWatchdogInterval);
        session.producerWatchdogInterval = null;
      }

      if (code !== 0 && !session.isClosed) {
        handleSessionError(
          session,
          new Error(
            session.producerStderrSnippet?.trim().length > 0
              ? `Session producer exited with code ${code}: ${normalizeErrorBodySnippet(session.producerStderrSnippet)}`
              : `Session producer exited with code ${code}`,
          ),
        );
        return;
      }

      try {
        await hydrateSessionDurationFromSegmentList(session, {
          waitForEntries: true,
        });
      } catch (error) {
        logStage(
          session.requestId,
          "Failed to hydrate session duration from segment list",
          {
            message: error instanceof Error ? error.message : String(error),
          },
        );
      }

      session.mediaDurationMs = Math.max(
        session.mediaDurationMs ?? 0,
        session.availableUntilMs,
      );
      logStage(session.requestId, "Session producer finished", {
        durationMs: Date.now() - session.producerStartedAt,
        availableUntilMs: session.availableUntilMs,
        mediaDurationMs: session.mediaDurationMs,
      });
      maybeQueueChunks(session);
    })().catch((error) => {
      handleSessionError(session, error);
    });
  });
}

async function acquireRemoteSessionSource(session) {
  try {
    await runSessionStep(
      session,
      downloadRemoteMediaToFile({
        mediaUrl: session.mediaUrl,
        pathFor: () => session.sourceCopyPath,
      }),
    );
    if (session.isClosed) {
      return;
    }
    session.mediaUrl = session.sourceCopyPath;
    startSessionProducer(session);
  } catch (error) {
    if (!session.isClosed) {
      handleSessionError(session, error);
    }
  }
}

export async function createAudioSession({
  mediaUrl = null,
  requestId,
  forceTranscode = false,
  deferProducer = false,
  hlsDirectMode = false,
  mediaDurationMs = null,
  sourceType = "unknown",
  inputFormatHint = null,
  chunkStrategy: rawChunkStrategy = null,
}) {
  return runBoundaryEffect(
    runLoggedStep({
      requestId,
      step: "create-audio-session",
      details: {
        hasMediaUrl: mediaUrl != null,
        hlsDirectMode,
        forceTranscode,
        deferProducer,
        sourceType,
        inputFormatHint,
      },
      successDetails: (session) => ({
        sessionId: session.sessionId,
        mediaDurationMs: session.mediaDurationMs,
        deliveryMode: session.profile.mode,
        contentType: session.profile.contentType,
        chunkStrategy: session.chunkStrategy,
      }),
      operation: () =>
        attempt(async () => {
          const profile = selectAudioProfile({ forceTranscode });
          const tempDir = await mkdtemp(
            join(tmpdir(), "memex-media-transcription-session-"),
          );
          const segmentsDir = join(tempDir, "segments");
          await mkdir(segmentsDir, { recursive: true });

          const sessionId = randomUUID();
          const session = {
            sessionId,
            requestId,
            mediaUrl,
            mediaDurationMs:
              Number.isFinite(mediaDurationMs) && mediaDurationMs > 0
                ? mediaDurationMs
                : null,
            profile,
            sourceType,
            hlsDirectMode,
            inputFormatHint,
            chunkStrategy: normalizeChunkStrategy(rawChunkStrategy),
            tempDir,
            segmentsDir,
            sourceCopyPath: join(tempDir, "source-media"),
            initSegmentPath: join(tempDir, FMP4_INIT_SEGMENT_FILE_NAME),
            segmentListPath: join(
              tempDir,
              usesFragmentedMp4Segments(profile)
                ? "segments.m3u8"
                : "segments.csv",
            ),
            segmentEntries: [],
            segmentListReadPromise: null,
            nextSegmentCursor: 0,
            lifetime: new AbortController(),
            closed: null,
            producer: null,
            producerEnded: null,
            producerFinished: false,
            producerStartedAt: null,
            sourceUploadPromise: null,
            transcriptionInProgress: false,
            producerStderrSnippet: "",
            producerWatchdogInterval: null,
            lastProducerProgressAt: null,
            availableUntilMs: 0,
            didLogFirstAudioBytes: false,
            currentChunkStartMs: 0,
            nextChunkIndex: 0,
            silenceBoundariesMs: [],
            chunkQueue: [],
            waiters: [],
            error: null,
            isFinished: false,
            isClosed: false,
          };

          sessions.set(sessionId, session);
          if (!deferProducer && mediaUrl) {
            session.sourceUploadPromise = acquireRemoteSessionSource(session);
          }

          return session;
        }),
    }),
  );
}
