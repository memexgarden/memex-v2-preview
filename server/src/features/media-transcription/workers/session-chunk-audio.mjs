import { Effect } from "effect";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { logStage, withWaitWarning } from "./stage-log.mjs";
import {
  findChunkEndEntryIndex,
  refreshSegmentEntries,
  usesFragmentedMp4Segments,
} from "./session-segments.mjs";
import { LOCAL_MEDIA_ANALYSIS_TIMEOUT_MS } from "./worker-config.mjs";
import { attempt, removeDirectory, withTimeLimit } from "./worker-effects.mjs";
import { runFfmpegCommandWithTimeout } from "./ffmpeg-process.mjs";

const SEGMENT_POLL_MS = 25;

function pollChunkSegments(session, chunk) {
  return Effect.gen(function* () {
    while (true) {
      if (session.error) {
        return yield* Effect.fail(session.error);
      }
      if (session.isClosed) {
        return yield* Effect.fail(
          new Error("Audio session closed before chunk was ready"),
        );
      }

      // Read before the segment list: segments that the producer writes
      // while the list is read count only in the next round.
      const { producerFinished } = session;
      yield* refreshSegmentEntries(session);
      const endEntryIndex = findChunkEndEntryIndex(session, chunk);
      if (endEntryIndex != null) {
        return endEntryIndex;
      }
      if (producerFinished) {
        return yield* Effect.fail(
          new Error(
            "Audio session finished before expected chunk segments were written",
          ),
        );
      }

      yield* Effect.sleep(SEGMENT_POLL_MS);
    }
  });
}

function waitForChunkSegments(session, chunk) {
  return Effect.gen(function* () {
    const startedAt = Date.now();
    const details = {
      sessionId: session.sessionId,
      chunkIndex: chunk.chunkIndex,
      startMs: chunk.startMs,
      endMs: chunk.endMs,
    };
    logStage(session.requestId, "Waiting for session chunk segments", details);

    const endEntryIndex = yield* pollChunkSegments(session, chunk).pipe(
      (poll) =>
        withTimeLimit(poll, {
          message: "Session chunk segments timed out",
          milliseconds: LOCAL_MEDIA_ANALYSIS_TIMEOUT_MS,
        }),
      (poll) =>
        withWaitWarning(poll, {
          requestId: session.requestId,
          message: "Still waiting for session chunk segments",
          details: {
            ...details,
            nextSegmentCursor: session.nextSegmentCursor,
          },
        }),
    );
    logStage(session.requestId, "Session chunk segments ready", {
      sessionId: session.sessionId,
      chunkIndex: chunk.chunkIndex,
      endEntryIndex,
      waitDurationMs: Date.now() - startedAt,
    });
    return endEntryIndex;
  });
}

function formatFfmpegConcatFilePath(filePath) {
  return `file '${filePath.replaceAll("'", "'\\''")}'`;
}

function concatSegments({ chunkDir, outputPath, segmentPaths, session }) {
  return Effect.gen(function* () {
    const concatListPath = join(chunkDir, "segments.txt");
    yield* attempt((signal) =>
      writeFile(
        concatListPath,
        `${segmentPaths.map(formatFfmpegConcatFilePath).join("\n")}\n`,
        { encoding: "utf8", signal },
      ),
    );
    yield* runFfmpegCommandWithTimeout({
      args: [
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        concatListPath,
        "-c",
        "copy",
        outputPath,
      ],
      cwd: session.tempDir,
      requestId: session.requestId,
      stage: "session-chunk-remux",
      timeoutMs: 60_000,
    });
  });
}

function remuxMp4Fragments({ chunkDir, outputPath, segmentPaths, session }) {
  return Effect.gen(function* () {
    const rawFragmentPath = join(chunkDir, "fragmented.m4a");
    const buffers = yield* Effect.forEach(
      [session.initSegmentPath, ...segmentPaths],
      (path) => attempt((signal) => readFile(path, { signal })),
    );
    yield* attempt((signal) =>
      writeFile(rawFragmentPath, Buffer.concat(buffers), { signal }),
    );
    yield* runFfmpegCommandWithTimeout({
      args: [
        "-hide_banner",
        "-nostdin",
        "-loglevel",
        "error",
        "-y",
        "-i",
        rawFragmentPath,
        "-map",
        "0:a:0",
        "-c:a",
        "copy",
        "-movflags",
        "+faststart",
        "-avoid_negative_ts",
        "make_zero",
        outputPath,
      ],
      cwd: session.tempDir,
      requestId: session.requestId,
      stage: "session-fmp4-chunk-remux",
      timeoutMs: 60_000,
    });
  });
}

function buildAudioFromSegments({ chunk, segmentPaths, session }) {
  return Effect.acquireUseRelease(
    attempt(async () => {
      const chunkDir = join(session.tempDir, `chunk-${chunk.chunkIndex}`);
      await mkdir(chunkDir, { recursive: true });
      return chunkDir;
    }),
    (chunkDir) =>
      Effect.gen(function* () {
        const isMp4 = usesFragmentedMp4Segments(session.profile);
        const outputPath = join(chunkDir, isMp4 ? "chunk.m4a" : "chunk.mp3");
        const joinSegments = isMp4 ? remuxMp4Fragments : concatSegments;
        yield* joinSegments({ chunkDir, outputPath, segmentPaths, session });
        return yield* attempt((signal) => readFile(outputPath, { signal }));
      }),
    removeDirectory,
  );
}

/**
 * Builds the audio of the next chunk from its segments and removes them. When
 * it is stopped, the segments stay and the same chunk can be built again.
 */
export function buildChunkBuffer(session, chunk) {
  return Effect.gen(function* () {
    const endEntryIndex = yield* waitForChunkSegments(session, chunk);
    const segmentPaths = session.segmentEntries
      .slice(session.nextSegmentCursor, endEntryIndex)
      .map(({ fileName }) =>
        fileName.startsWith("/")
          ? fileName
          : join(session.segmentsDir, fileName),
      );
    if (segmentPaths.length === 0) {
      return yield* Effect.fail(
        new Error("Audio session produced an empty chunk segment range"),
      );
    }

    const audioBuffer = yield* buildAudioFromSegments({
      chunk,
      segmentPaths,
      session,
    });
    yield* Effect.forEach(
      segmentPaths,
      (path) => attempt(() => rm(path, { force: true })),
      { concurrency: "unbounded", discard: true },
    ).pipe(
      Effect.andThen(
        Effect.sync(() => {
          session.nextSegmentCursor = endEntryIndex;
          chunk.isBuilt = true;
        }),
      ),
      Effect.uninterruptible,
    );

    logStage(session.requestId, "Session chunk buffer ready", {
      chunkIndex: chunk.chunkIndex,
      startMs: chunk.startMs,
      endMs: chunk.endMs,
      durationMs: chunk.endMs - chunk.startMs,
      audioBytes: audioBuffer.length,
      estimatedBytes: chunk.estimatedBytes ?? null,
      segmentCount: segmentPaths.length,
      queueDepth: session.chunkQueue.length,
    });
    return audioBuffer;
  });
}
