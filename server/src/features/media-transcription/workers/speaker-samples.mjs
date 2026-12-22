import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
  XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
} from "./worker-config.mjs";
import { runFfmpegCommandWithTimeout } from "./ffmpeg-process.mjs";

const XAI_FILE_STT_DEFAULT_SAMPLE_SILENCE_SECONDS = 1;

async function createSyntheticSpeakerSampleAudio({
  audioBitrate,
  audioPath,
  refs,
  requestId,
  sampleSeconds = XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
  silenceSeconds = XAI_FILE_STT_DEFAULT_SAMPLE_SILENCE_SECONDS,
  tempDir,
}) {
  const sampleDir = join(tempDir, `samples-rank-${refs[0]?.rank ?? "unknown"}`);
  await mkdir(sampleDir, { recursive: true });
  const sampleFiles = [];
  const selectedWindows = [];

  for (let index = 0; index < refs.length; index += 1) {
    const ref = refs[index];
    if (!ref.sampleWindow) {
      continue;
    }

    const durationSeconds = Math.min(
      sampleSeconds,
      Math.max(0, ref.sampleWindow.durationSeconds),
    );
    if (durationSeconds <= 0) {
      continue;
    }

    const absoluteStartSeconds =
      ref.chunkStartSeconds + ref.sampleWindow.startSeconds;
    const samplePath = join(sampleDir, `sample-${index}.m4a`);

    await runFfmpegCommandWithTimeout({
      args: [
        "-hide_banner",
        "-y",
        "-ss",
        String(absoluteStartSeconds),
        "-i",
        audioPath,
        "-t",
        String(durationSeconds),
        "-vn",
        "-c:a",
        "aac",
        "-b:a",
        audioBitrate,
        samplePath,
      ],
      cwd: tempDir,
      requestId,
      stage: "xai-file-stt-speaker-sample-cut",
      timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
    });

    sampleFiles.push(samplePath);
    selectedWindows.push({
      ...ref,
      absoluteStartSeconds,
      durationSeconds,
    });
  }

  if (sampleFiles.length < 2) {
    return null;
  }

  const silencePath = join(sampleDir, "silence.m4a");
  await runFfmpegCommandWithTimeout({
    args: [
      "-hide_banner",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=44100:cl=mono",
      "-t",
      String(silenceSeconds),
      "-c:a",
      "aac",
      "-b:a",
      audioBitrate,
      silencePath,
    ],
    cwd: tempDir,
    requestId,
    stage: "xai-file-stt-silence-sample",
    timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
  });

  const inputFiles = [];
  for (let index = 0; index < sampleFiles.length; index += 1) {
    inputFiles.push(sampleFiles[index]);
    if (index < sampleFiles.length - 1) {
      inputFiles.push(silencePath);
    }
  }

  const outputPath = join(sampleDir, "synthetic-speaker-test.m4a");
  await runFfmpegCommandWithTimeout({
    args: [
      "-hide_banner",
      "-y",
      ...inputFiles.flatMap((filePath) => ["-i", filePath]),
      "-filter_complex",
      `${inputFiles.map((_, index) => `[${index}:a]`).join("")}concat=n=${inputFiles.length}:v=0:a=1[a]`,
      "-map",
      "[a]",
      "-c:a",
      "aac",
      "-b:a",
      audioBitrate,
      outputPath,
    ],
    cwd: tempDir,
    requestId,
    stage: "xai-file-stt-speaker-sample-concat",
    timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
  });

  return {
    contentType: "audio/mp4",
    fileName: "synthetic-speaker-test.m4a",
    path: outputPath,
    selectedWindows,
  };
}

export async function createSyntheticSpeakerSampleAudioFromVideoChunks({
  audioBitrate,
  mediaChunks,
  refs,
  requestId,
  sampleSeconds = XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
  silenceSeconds = XAI_FILE_STT_DEFAULT_SAMPLE_SILENCE_SECONDS,
  tempDir,
}) {
  const sampleDir = join(tempDir, `samples-rank-${refs[0]?.rank ?? "unknown"}`);
  await mkdir(sampleDir, { recursive: true });
  const chunksByIndex = new Map(
    mediaChunks.map((chunk) => [chunk.chunkIndex, chunk]),
  );
  const sampleFiles = [];
  const selectedWindows = [];

  for (let index = 0; index < refs.length; index += 1) {
    const ref = refs[index];
    const mediaChunk = chunksByIndex.get(ref.chunkIndex);
    if (!ref.sampleWindow || !mediaChunk) {
      continue;
    }

    const durationSeconds = Math.min(
      sampleSeconds,
      Math.max(0, ref.sampleWindow.durationSeconds),
    );
    if (durationSeconds <= 0) {
      continue;
    }

    const absoluteStartSeconds =
      ref.chunkStartSeconds + ref.sampleWindow.startSeconds;
    const samplePath = join(sampleDir, `sample-${index}.m4a`);

    await runFfmpegCommandWithTimeout({
      args: [
        "-hide_banner",
        "-y",
        "-ss",
        String(ref.sampleWindow.startSeconds),
        "-i",
        mediaChunk.path,
        "-t",
        String(durationSeconds),
        "-vn",
        "-c:a",
        "aac",
        "-b:a",
        audioBitrate,
        samplePath,
      ],
      cwd: tempDir,
      requestId,
      stage: "xai-file-stt-video-speaker-sample-cut",
      timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
    });

    sampleFiles.push(samplePath);
    selectedWindows.push({
      ...ref,
      absoluteStartSeconds,
      durationSeconds,
    });
  }

  if (sampleFiles.length < 2) {
    return null;
  }

  const silencePath = join(sampleDir, "silence.m4a");
  await runFfmpegCommandWithTimeout({
    args: [
      "-hide_banner",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=44100:cl=mono",
      "-t",
      String(silenceSeconds),
      "-c:a",
      "aac",
      "-b:a",
      audioBitrate,
      silencePath,
    ],
    cwd: tempDir,
    requestId,
    stage: "xai-file-stt-silence-sample",
    timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
  });

  const inputFiles = [];
  for (let index = 0; index < sampleFiles.length; index += 1) {
    inputFiles.push(sampleFiles[index]);
    if (index < sampleFiles.length - 1) {
      inputFiles.push(silencePath);
    }
  }

  const outputPath = join(sampleDir, "synthetic-speaker-test.m4a");
  await runFfmpegCommandWithTimeout({
    args: [
      "-hide_banner",
      "-y",
      ...inputFiles.flatMap((filePath) => ["-i", filePath]),
      "-filter_complex",
      `${inputFiles.map((_, index) => `[${index}:a]`).join("")}concat=n=${inputFiles.length}:v=0:a=1[a]`,
      "-map",
      "[a]",
      "-c:a",
      "aac",
      "-b:a",
      audioBitrate,
      outputPath,
    ],
    cwd: tempDir,
    requestId,
    stage: "xai-file-stt-speaker-sample-concat",
    timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
  });

  return {
    contentType: "audio/mp4",
    fileName: "synthetic-speaker-test.m4a",
    path: outputPath,
    selectedWindows,
  };
}
