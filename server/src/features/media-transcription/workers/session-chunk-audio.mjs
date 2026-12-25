import { Effect } from "effect";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { logStage, withWaitWarning } from "./stage-log.mjs";
import {
  findChunkEndEntryIndex,
  refreshSegmentEntries,
  usesFragmentedMp4Segments,
} from "./session-segments.mjs";
import { runSessionStep } from "./session-state.mjs";
import { LOCAL_MEDIA_ANALYSIS_TIMEOUT_MS } from "./worker-config.mjs";
import { attempt, withTimeLimit } from "./worker-effects.mjs";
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
      yield* attempt(() => refreshSegmentEntries(session));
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

async function removeSessionChunkFiles(chunkDir, segmentPaths) {
  const removals = await Promise.allSettled([
    ...segmentPaths.map((segmentPath) => rm(segmentPath, { force: true })),
    rm(chunkDir, { recursive: true, force: true }),
  ]);
  const failure = removals.find((removal) => removal.status === "rejected");
  if (failure) {
    throw failure.reason;
  }
}

async function buildTranscodedChunkBuffer(session, chunk, segmentEntries) {
  const chunkDir = join(session.tempDir, `chunk-${chunk.chunkIndex}`);
  await mkdir(chunkDir, { recursive: true });

  const concatListPath = join(chunkDir, "segments.txt");
  const outputPath = join(chunkDir, `chunk-${chunk.chunkIndex}.mp3`);
  const segmentPaths = segmentEntries.map((segmentEntry) =>
    segmentEntry.fileName.startsWith("/")
      ? segmentEntry.fileName
      : join(session.segmentsDir, segmentEntry.fileName),
  );

  await writeFile(
    concatListPath,
    `${segmentPaths.map(formatFfmpegConcatFilePath).join("\n")}\n`,
    "utf8",
  );
  await runSessionStep(
    session,
    runFfmpegCommandWithTimeout({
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
    }),
  );

  const audioBuffer = await readFile(outputPath);
  await removeSessionChunkFiles(chunkDir, segmentPaths);

  return audioBuffer;
}

async function buildFragmentedMp4ChunkBuffer(session, chunk, segmentEntries) {
  const chunkDir = join(session.tempDir, `chunk-${chunk.chunkIndex}`);
  await mkdir(chunkDir, { recursive: true });

  const rawFragmentPath = join(
    chunkDir,
    `chunk-${chunk.chunkIndex}.fragmented.m4a`,
  );
  const outputPath = join(chunkDir, `chunk-${chunk.chunkIndex}.m4a`);
  const segmentPaths = segmentEntries.map((segmentEntry) =>
    segmentEntry.fileName.startsWith("/")
      ? segmentEntry.fileName
      : join(session.segmentsDir, segmentEntry.fileName),
  );

  const buffers = [await readFile(session.initSegmentPath)];
  for (const segmentPath of segmentPaths) {
    buffers.push(await readFile(segmentPath));
  }
  await writeFile(rawFragmentPath, Buffer.concat(buffers));

  await runSessionStep(
    session,
    runFfmpegCommandWithTimeout({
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
    }),
  );

  const audioBuffer = await readFile(outputPath);
  await removeSessionChunkFiles(chunkDir, segmentPaths);

  return audioBuffer;
}

export async function buildChunkBuffer(session, chunk) {
  logStage(session.requestId, "Building session chunk buffer", {
    sessionId: session.sessionId,
    chunkIndex: chunk.chunkIndex,
    startMs: chunk.startMs,
    endMs: chunk.endMs,
  });
  const endEntryIndex = await runSessionStep(
    session,
    waitForChunkSegments(session, chunk),
  );
  const segmentEntries = session.segmentEntries.slice(
    session.nextSegmentCursor,
    endEntryIndex,
  );
  if (segmentEntries.length === 0) {
    throw new Error("Audio session produced an empty chunk segment range");
  }

  let audioBuffer;
  if (usesFragmentedMp4Segments(session.profile)) {
    audioBuffer = await buildFragmentedMp4ChunkBuffer(
      session,
      chunk,
      segmentEntries,
    );
  } else {
    audioBuffer = await buildTranscodedChunkBuffer(
      session,
      chunk,
      segmentEntries,
    );
  }
  session.nextSegmentCursor = endEntryIndex;

  logStage(session.requestId, "Session chunk buffer ready", {
    chunkIndex: chunk.chunkIndex,
    startMs: chunk.startMs,
    endMs: chunk.endMs,
    durationMs: chunk.endMs - chunk.startMs,
    audioBytes: audioBuffer.length,
    estimatedBytes: chunk.estimatedBytes ?? null,
    segmentCount: segmentEntries.length,
    queueDepth: session.chunkQueue.length,
  });

  return audioBuffer;
}
