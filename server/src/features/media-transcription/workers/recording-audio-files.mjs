import { Effect } from "effect";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
  XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
} from "./worker-config.mjs";
import { runFfmpegCommandWithTimeout } from "./ffmpeg-process.mjs";
import { downloadRemoteMediaToFile } from "./remote-destination.mjs";
import { attempt } from "./worker-effects.mjs";
import { extractAudioTrackFromMp4 } from "./xai-file-transcription.mjs";

const RECORDING_DOWNLOAD_CONCURRENCY = 8;

function getAudioRecordingChunkExtension(mimeType) {
  const normalized = String(mimeType ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (normalized === "audio/webm" || normalized === "video/webm") {
    return "webm";
  }
  if (normalized === "audio/mp4" || normalized === "audio/aac") {
    return "m4a";
  }
  if (normalized === "video/mp4") {
    return "mp4";
  }
  if (normalized === "audio/wav" || normalized === "audio/x-wav") {
    return "wav";
  }
  if (normalized === "audio/mpeg" || normalized === "audio/mp3") {
    return "mp3";
  }
  if (normalized === "audio/ogg" || normalized === "application/ogg") {
    return "ogg";
  }
  if (normalized === "audio/opus") {
    return "opus";
  }
  return "bin";
}

function getAudioRecordingChunkContentType(mimeType) {
  const normalized = String(mimeType ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (normalized === "audio/webm" || normalized === "video/webm") {
    return "audio/webm";
  }
  if (normalized === "audio/mpeg" || normalized === "audio/mp3") {
    return "audio/mpeg";
  }
  if (normalized === "audio/ogg" || normalized === "application/ogg") {
    return "audio/ogg";
  }
  if (normalized === "audio/opus") {
    return "audio/opus";
  }
  return normalized || "application/octet-stream";
}

export function splitAudioFileForXaiChunks({
  audioPath,
  contentType,
  chunkDurationSeconds = XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
  extension,
  requestId,
  tempDir,
}) {
  return Effect.gen(function* () {
    const chunksDir = join(tempDir, "chunks");
    yield* attempt(() => mkdir(chunksDir, { recursive: true }));

    yield* runFfmpegCommandWithTimeout({
      args: [
        "-hide_banner",
        "-y",
        "-i",
        audioPath,
        "-f",
        "segment",
        "-segment_time",
        String(chunkDurationSeconds),
        "-reset_timestamps",
        "1",
        "-c",
        "copy",
        join(chunksDir, `chunk-%03d.${extension}`),
      ],
      cwd: tempDir,
      requestId,
      stage: "xai-file-stt-audio-chunking",
      timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
    });

    const chunkFiles = (yield* attempt(() => readdir(chunksDir)))
      .filter((fileName) =>
        new RegExp(`^chunk-\\d+\\.${extension}$`).test(fileName),
      )
      .sort();

    return chunkFiles.map((fileName, index) => ({
      chunkIndex: index,
      contentType,
      fileName,
      path: join(chunksDir, fileName),
      startSeconds: index * chunkDurationSeconds,
    }));
  });
}

function escapeFfmpegConcatPath(filePath) {
  return filePath.replaceAll("'", "'\\''");
}

function downloadRecordingSource({
  audioBitrate,
  index,
  mediaUrl,
  requestId,
  sourcesDir,
}) {
  return Effect.gen(function* () {
    const sourceName = `source-${String(index).padStart(6, "0")}`;
    const source = yield* downloadRemoteMediaToFile({
      describeFailure: (status) =>
        `Failed to download audio recording chunk ${index} (${status})`,
      mediaUrl,
      pathFor: (mimeType) =>
        join(
          sourcesDir,
          `${sourceName}.${getAudioRecordingChunkExtension(getAudioRecordingChunkContentType(mimeType))}`,
        ),
    });
    const contentType = getAudioRecordingChunkContentType(source.contentType);
    if (contentType !== "video/mp4") {
      return { contentType, sourcePath: source.outputPath };
    }

    const extractedAudioPath = join(sourcesDir, `${sourceName}.m4a`);
    yield* extractAudioTrackFromMp4({
      audioBitrate,
      inputPath: source.outputPath,
      outputPath: extractedAudioPath,
      requestId,
      stage: "speaker-id-mp4-audio-extraction",
    });
    return { contentType: "audio/mp4", sourcePath: extractedAudioPath };
  });
}

export function assembleRemoteAudioFiles({
  audioBitrate = "64k",
  mediaUrls,
  requestId,
  tempDir,
}) {
  return Effect.gen(function* () {
    const sourcesDir = join(tempDir, "recording-sources");
    yield* attempt(() => mkdir(sourcesDir, { recursive: true }));
    const sourcePaths = yield* Effect.forEach(
      mediaUrls,
      (mediaUrl, index) =>
        downloadRecordingSource({
          audioBitrate,
          index,
          mediaUrl,
          requestId,
          sourcesDir,
        }),
      { concurrency: RECORDING_DOWNLOAD_CONCURRENCY },
    );

    const contentType = sourcePaths[0]?.contentType;
    if (!contentType) {
      return yield* Effect.fail(
        new Error("Audio recording has no source chunks"),
      );
    }
    if (sourcePaths.some((source) => source.contentType !== contentType)) {
      return yield* Effect.fail(
        new Error(
          "Audio recording speaker identification requires all chunks to use one audio format",
        ),
      );
    }
    const extension = getAudioRecordingChunkExtension(contentType);
    if (extension === "bin") {
      return yield* Effect.fail(
        new Error(`Unsupported audio recording source format ${contentType}`),
      );
    }

    const concatListPath = join(sourcesDir, "sources.txt");
    yield* attempt(() =>
      writeFile(
        concatListPath,
        `${sourcePaths
          .map(
            ({ sourcePath }) => `file '${escapeFfmpegConcatPath(sourcePath)}'`,
          )
          .join("\n")}\n`,
        "utf8",
      ),
    );
    const assembledAudioPath = join(
      tempDir,
      `assembled-recording.${extension}`,
    );
    yield* runFfmpegCommandWithTimeout({
      args: [
        "-hide_banner",
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        concatListPath,
        "-vn",
        "-c:a",
        "copy",
        assembledAudioPath,
      ],
      cwd: tempDir,
      requestId,
      stage: "speaker-id-recording-assembly",
      timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
    });

    return { assembledAudioPath, contentType, extension };
  });
}
