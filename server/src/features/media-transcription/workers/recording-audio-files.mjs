import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { mapWithConcurrency } from "./map-with-concurrency.mjs";
import { join } from "node:path";
import {
  XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
  XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
} from "./worker-config.mjs";
import { runFfmpegCommandWithTimeout } from "./ffmpeg-process.mjs";
import { fetchPublicRemoteUrl } from "./remote-destination.mjs";
import { extractAudioTrackFromMp4 } from "./xai-file-transcription.mjs";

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

export async function splitAudioFileForXaiChunks({
  audioPath,
  contentType,
  chunkDurationSeconds = XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
  extension,
  requestId,
  tempDir,
}) {
  const chunksDir = join(tempDir, "chunks");
  await mkdir(chunksDir, { recursive: true });

  await runFfmpegCommandWithTimeout({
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

  const chunkFiles = (await readdir(chunksDir))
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
}

function escapeFfmpegConcatPath(filePath) {
  return filePath.replaceAll("'", "'\\''");
}

export async function assembleRemoteAudioFiles({
  audioBitrate = "64k",
  mediaUrls,
  requestId,
  tempDir,
}) {
  const sourcesDir = join(tempDir, "recording-sources");
  await mkdir(sourcesDir, { recursive: true });
  const sourcePaths = await mapWithConcurrency(
    mediaUrls,
    Math.min(8, mediaUrls.length),
    async (mediaUrl, index) => {
      const { response } = await fetchPublicRemoteUrl(mediaUrl);
      if (!response.ok || !response.body) {
        throw new Error(
          `Failed to download audio recording chunk ${index} (${response.status})`,
        );
      }

      const contentType = getAudioRecordingChunkContentType(
        response.headers.get("content-type"),
      );
      const sourcePath = join(
        sourcesDir,
        `source-${String(index).padStart(6, "0")}.${getAudioRecordingChunkExtension(contentType)}`,
      );
      await pipeline(
        Readable.fromWeb(response.body),
        createWriteStream(sourcePath),
      );

      if (contentType === "video/mp4") {
        const extractedAudioPath = join(
          sourcesDir,
          `source-${String(index).padStart(6, "0")}.m4a`,
        );
        await extractAudioTrackFromMp4({
          audioBitrate,
          inputPath: sourcePath,
          outputPath: extractedAudioPath,
          requestId,
          stage: "speaker-id-mp4-audio-extraction",
        });
        return {
          contentType: "audio/mp4",
          sourcePath: extractedAudioPath,
        };
      }

      return { contentType, sourcePath };
    },
  );

  const contentType = sourcePaths[0]?.contentType;
  if (!contentType) {
    throw new Error("Audio recording has no source chunks");
  }
  if (sourcePaths.some((source) => source.contentType !== contentType)) {
    throw new Error(
      "Audio recording speaker identification requires all chunks to use one audio format",
    );
  }
  const extension = getAudioRecordingChunkExtension(contentType);
  if (extension === "bin") {
    throw new Error(`Unsupported audio recording source format ${contentType}`);
  }

  const concatListPath = join(sourcesDir, "sources.txt");
  await writeFile(
    concatListPath,
    `${sourcePaths
      .map(({ sourcePath }) => `file '${escapeFfmpegConcatPath(sourcePath)}'`)
      .join("\n")}\n`,
    "utf8",
  );
  const assembledAudioPath = join(tempDir, `assembled-recording.${extension}`);
  await runFfmpegCommandWithTimeout({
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
}
