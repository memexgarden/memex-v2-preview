import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { formatSeconds } from "./ffmpeg-process.mjs";
import {
  FMP4_INIT_SEGMENT_FILE_NAME,
  SEGMENT_DURATION_MS,
} from "./worker-config.mjs";

export function selectAudioProfile({ forceTranscode = false }) {
  if (forceTranscode) {
    return {
      mode: "transcode",
      contentType: "audio/mp4",
      extension: "m4a",
      outputArgs: ["-c:a", "aac", "-b:a", "64k"],
    };
  }

  return {
    mode: "copy",
    contentType: "audio/mp4",
    extension: "m4a",
    outputArgs: ["-c:a", "copy"],
  };
}

export function usesFragmentedMp4Segments(profile) {
  return profile?.contentType === "audio/mp4";
}

function shouldForceTranscodeForMediaMimeType(mediaMimeType) {
  const normalized = String(mediaMimeType ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();
  if (!normalized) {
    return false;
  }

  return ![
    "audio/aac",
    "audio/mp4",
    "audio/x-m4a",
    "video/mp4",
    "video/quicktime",
  ].includes(normalized);
}

function getSegmentTemplate(session) {
  return join(session.segmentsDir, `segment-%06d.${session.profile.extension}`);
}

export function parseSegmentListEntry(line) {
  const [rawFileName, startSeconds, endSeconds] = line.split(",");
  const fileName = rawFileName?.replace(/^"|"$/g, "");
  if (!fileName || !startSeconds || !endSeconds) {
    return null;
  }

  const startMs = Math.round(Number.parseFloat(startSeconds) * 1000);
  const endMs = Math.round(Number.parseFloat(endSeconds) * 1000);
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs <= startMs
  ) {
    return null;
  }

  return {
    fileName,
    startMs,
    endMs,
  };
}

function parseHlsSegmentList(contents) {
  const lines = contents
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const entries = [];
  let currentStartMs = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.startsWith("#EXTINF:")) {
      continue;
    }

    const durationSeconds = Number.parseFloat(
      line.slice("#EXTINF:".length).split(",", 1)[0],
    );
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      continue;
    }

    const fileName = lines[index + 1];
    if (!fileName || fileName.startsWith("#")) {
      continue;
    }

    const durationMs = Math.round(durationSeconds * 1000);
    entries.push({
      fileName,
      startMs: currentStartMs,
      endMs: currentStartMs + durationMs,
    });
    currentStartMs += durationMs;
  }

  return entries;
}

export function getSegmentOutputArgs(session) {
  if (usesFragmentedMp4Segments(session.profile)) {
    // MP4 output emits short fMP4/HLS fragments so chunk uploads can stay
    // in Groq-compatible audio/mp4 form for both copy and AAC transcode.
    return [
      ...session.profile.outputArgs,
      "-f",
      "hls",
      "-hls_time",
      formatSeconds(SEGMENT_DURATION_MS),
      "-hls_list_size",
      "0",
      "-hls_playlist_type",
      "event",
      "-hls_segment_type",
      "fmp4",
      "-hls_fmp4_init_filename",
      FMP4_INIT_SEGMENT_FILE_NAME,
      "-hls_segment_filename",
      join(session.segmentsDir, "segment-%06d.m4s"),
      session.segmentListPath,
    ];
  }

  return [
    ...session.profile.outputArgs,
    "-f",
    "segment",
    "-segment_time",
    formatSeconds(SEGMENT_DURATION_MS),
    "-segment_start_number",
    "0",
    "-reset_timestamps",
    "1",
    "-segment_list",
    session.segmentListPath,
    "-segment_list_type",
    "csv",
    "-segment_list_flags",
    "+live",
    "-segment_list_size",
    "0",
    "-segment_format",
    "mp3",
    getSegmentTemplate(session),
  ];
}

export function getReadySegmentCount(session) {
  return session.segmentEntries.length;
}

export async function refreshSegmentEntries(session) {
  if (session.segmentListReadPromise) {
    return session.segmentListReadPromise;
  }

  session.segmentListReadPromise = (async () => {
    try {
      await access(session.segmentListPath);
      const contents = await readFile(session.segmentListPath, "utf8");
      const entries = usesFragmentedMp4Segments(session.profile)
        ? parseHlsSegmentList(contents)
        : contents
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line.length > 0)
            .map(parseSegmentListEntry)
            .filter(Boolean);

      session.segmentEntries = entries;
    } catch {
      // Keep the previous entries if reading the segment list fails.
    } finally {
      session.segmentListReadPromise = null;
    }
  })();

  await session.segmentListReadPromise;
}

export function findChunkEndEntryIndex(session, chunk) {
  const matchingIndex = session.segmentEntries.findIndex(
    (entry, index) =>
      index >= session.nextSegmentCursor && entry.endMs >= chunk.endMs,
  );

  if (matchingIndex !== -1) {
    return matchingIndex + 1;
  }

  if (
    session.producerFinished &&
    session.nextSegmentCursor < session.segmentEntries.length
  ) {
    return session.segmentEntries.length;
  }

  return null;
}
