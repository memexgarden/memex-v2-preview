import { Effect, Exit, Scope } from "effect";
import { finished } from "node:stream/promises";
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
  spawnFfmpeg,
} from "./ffmpeg-process.mjs";
import {
  closeSession,
  handleSessionError,
  makeSessionClose,
  sessions,
} from "./session-state.mjs";
import {
  FMP4_INIT_SEGMENT_FILE_NAME,
  LOCAL_MEDIA_INPUT_ARGS,
  SEGMENT_DURATION_MS,
  SILENCE_MIN_DURATION_SECONDS,
  SILENCE_THRESHOLD_DB,
} from "./worker-config.mjs";
import { attempt, removeDirectory } from "./worker-effects.mjs";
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

function writeToOutput({ allWritten, chunk, output }) {
  return Effect.suspend(() =>
    output.write(chunk)
      ? Effect.void
      : attempt((signal) =>
          // An output that ended early never drains.
          Promise.race([once(output, "drain", { signal }), allWritten]),
        ),
  );
}

/** Copies the source to each output, at the speed of the slowest one. */
function copyStream({ inputStream, outputs }) {
  return Effect.acquireUseRelease(
    Effect.sync(() => inputStream[Symbol.asyncIterator]()),
    (chunks) =>
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        const allWritten = Promise.all(
          outputs.map((output) =>
            finished(output, { cleanup: true, readable: false, signal }),
          ),
        );
        allWritten.catch(() => undefined);
        while (true) {
          const { done, value } = yield* attempt(() => chunks.next());
          if (done) break;
          for (const output of outputs) {
            yield* writeToOutput({ allWritten, chunk: value, output });
          }
        }
        for (const output of outputs) output.end();
        yield* attempt(() => allWritten);
      }).pipe(Effect.scoped),
    (chunks, exit) =>
      Effect.sync(() => {
        // Ends a source that is not read to its end. A source that sends
        // nothing would keep this waiting.
        if (Exit.isFailure(exit)) chunks.return?.().catch(() => undefined);
      }),
  );
}

function copySourceToSession(session, inputStream, producerInput = null) {
  return Effect.acquireUseRelease(
    Effect.sync(() => createWriteStream(session.sourceCopyPath)),
    (sourceCopy) =>
      copyStream({
        inputStream,
        outputs: producerInput ? [producerInput, sourceCopy] : [sourceCopy],
      }),
    (sourceCopy) =>
      Effect.sync(() => {
        // Node reports an open write of a destroyed file as an error, and an
        // error without a listener ends the process.
        sourceCopy.on("error", () => undefined);
        sourceCopy.destroy();
      }),
  );
}

/** Failures of the source also end the session for those who wait for it. */
const failSession = (session) =>
  Effect.tapError((error) =>
    Effect.sync(() => {
      handleSessionError(session, error);
      session.producer?.kill("SIGKILL");
    }),
  );

function shouldProduceFromUploadedSourceFile(inputFormatHint) {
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

function logProducerStalls(session, sourceType) {
  return Effect.gen(function* () {
    while (true) {
      yield* Effect.sleep(SESSION_PRODUCER_STALL_WARNING_MS);
      const stalledForMs = Date.now() - session.lastProducerProgressAt;
      if (stalledForMs < SESSION_PRODUCER_STALL_WARNING_MS) {
        continue;
      }

      logStage(
        session.requestId,
        session.availableUntilMs > 0
          ? "Session producer progress appears stalled"
          : "Session producer has not produced audio yet",
        {
          sessionId: session.sessionId,
          sourceType,
          availableUntilMs: session.availableUntilMs,
          stalledForMs,
          stderrSnippet:
            session.producerStderrSnippet.trim().length > 0
              ? normalizeErrorBodySnippet(session.producerStderrSnippet)
              : null,
        },
      );
    }
  });
}

function readProducerOutput(session, producer) {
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
}

function finishSessionProducer(session, code) {
  return Effect.gen(function* () {
    if (code !== 0) {
      const snippet = session.producerStderrSnippet.trim();
      return yield* Effect.fail(
        new Error(
          snippet.length > 0
            ? `Session producer exited with code ${code}: ${normalizeErrorBodySnippet(snippet)}`
            : `Session producer exited with code ${code}`,
        ),
      );
    }

    yield* hydrateSessionDurationFromSegmentList(session);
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
  });
}

/**
 * Starts the ffmpeg process that cuts the source into segments. The process
 * and the work around it belong to the session.
 */
export function startSessionProducer(
  session,
  { inputFormatHint: givenFormatHint = null, inputStream = null } = {},
) {
  return Effect.gen(function* () {
    const inputFormatHint = givenFormatHint ?? session.inputFormatHint;
    const { child: producer, ended } = yield* spawnFfmpeg({
      args: [
        "-hide_banner",
        "-nostdin",
        "-loglevel",
        "info",
        "-progress",
        "pipe:3",
        ...buildProducerInputArgs(
          inputStream,
          inputFormatHint,
          session.mediaUrl,
        ),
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
      stdio: ["pipe", "ignore", "pipe", "pipe"],
    });
    const sourceType = inputStream == null ? "url" : "stream";
    session.producer = producer;
    session.producerStartedAt = Date.now();
    session.lastProducerProgressAt = session.producerStartedAt;
    logStage(session.requestId, "Started session producer", {
      mediaUrl: inputStream == null ? session.mediaUrl : null,
      contentType: session.profile.contentType,
      mode: session.profile.mode,
      inputFormatHint,
      sourceType,
      sourceDescriptorType: session.sourceType,
      segmentDurationMs: SEGMENT_DURATION_MS,
      chunkStrategy: session.chunkStrategy,
    });
    readProducerOutput(session, producer);

    if (inputStream == null) {
      producer.stdin.end();
    } else {
      session.sourceUpload = yield* copySourceToSession(
        session,
        normalizeInputStream(inputStream),
        producer.stdin,
      ).pipe(failSession(session), Effect.forkScoped);
    }

    yield* ended.pipe(
      Effect.raceFirst(logProducerStalls(session, sourceType)),
      Effect.ensuring(
        Effect.sync(() => {
          session.producerFinished = true;
        }),
      ),
      Effect.flatMap(({ code }) => finishSessionProducer(session, code)),
      failSession(session),
      Effect.forkScoped,
    );
  }).pipe(Scope.provide(session.scope));
}

/** Gets the source file with `writeSource`, then starts the producer on it. */
function produceFromSourceFile(session, writeSource) {
  return Effect.gen(function* () {
    session.sourceUpload = yield* Effect.gen(function* () {
      yield* writeSource;
      session.mediaUrl = session.sourceCopyPath;
      yield* startSessionProducer(session);
    }).pipe(failSession(session), Effect.forkIn(session.scope));
  });
}

/** Starts to read an uploaded source. `session.sourceUpload` is its end. */
export function startSessionUpload(session, { inputFormatHint, inputStream }) {
  return shouldProduceFromUploadedSourceFile(inputFormatHint)
    ? produceFromSourceFile(session, copySourceToSession(session, inputStream))
    : startSessionProducer(session, { inputFormatHint, inputStream });
}

/** The folders of a session. They go when `scope` closes. */
function createSessionFolders(scope) {
  return Effect.gen(function* () {
    const tempDir = yield* Effect.acquireRelease(
      attempt(() =>
        mkdtemp(join(tmpdir(), "memex-media-transcription-session-")),
      ),
      (path) => removeDirectory(path).pipe(Effect.ignore),
    );
    const segmentsDir = join(tempDir, "segments");
    // A folder that is still being made would come back after its removal.
    yield* Effect.uninterruptible(attempt(() => mkdir(segmentsDir)));
    return { segmentsDir, tempDir };
  }).pipe(Scope.provide(scope));
}

function createAudioSession({
  mediaUrl = null,
  requestId,
  forceTranscode = false,
  deferProducer = false,
  hlsDirectMode = false,
  mediaDurationMs = null,
  sourceType = "unknown",
  inputFormatHint = null,
  chunkStrategy: rawChunkStrategy = null,
  scope,
}) {
  const createSession = Effect.gen(function* () {
    const profile = selectAudioProfile({ forceTranscode });
    const { segmentsDir, tempDir } = yield* createSessionFolders(scope);

    const session = {
      sessionId: randomUUID(),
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
      // Owns the work, the ffmpeg process and the files of the session.
      scope,
      close: null,
      tempDir,
      segmentsDir,
      sourceCopyPath: join(tempDir, "source-media"),
      initSegmentPath: join(tempDir, FMP4_INIT_SEGMENT_FILE_NAME),
      segmentListPath: join(
        tempDir,
        usesFragmentedMp4Segments(profile) ? "segments.m3u8" : "segments.csv",
      ),
      segmentEntries: [],
      nextSegmentCursor: 0,
      producer: null,
      producerFinished: false,
      producerStartedAt: null,
      sourceUpload: null,
      transcriptionInProgress: false,
      producerStderrSnippet: "",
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
    session.close = yield* makeSessionClose(session);
    sessions.set(session.sessionId, session);
    yield* Scope.addFinalizer(
      scope,
      Effect.sync(() => sessions.delete(session.sessionId)),
    );
    if (!deferProducer && mediaUrl) {
      yield* produceFromSourceFile(
        session,
        downloadRemoteMediaToFile({
          mediaUrl,
          pathFor: () => session.sourceCopyPath,
        }),
      );
    }

    return session;
  });

  return runLoggedStep({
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
    operation: () => createSession,
  });
}

/**
 * Creates a session for `use`. A stop can end the creation, which then leaves
 * nothing. `release` decides how the session ends after `use`.
 */
export function withAudioSession(options, use, release = closeSession) {
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const session = yield* restore(
        createAudioSession({ ...options, scope }),
      ).pipe(Effect.onError(() => Scope.close(scope, Exit.void)));
      return yield* restore(use(session)).pipe(
        Effect.onExit((exit) => release(session, exit)),
      );
    }),
  );
}
