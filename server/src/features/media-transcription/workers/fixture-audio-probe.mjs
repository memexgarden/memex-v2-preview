import { parseRemoteHlsMediaPlaylist } from "./hls-playlist.mjs";
import { pathToFileURL } from "node:url";
import { resolveFixturePath } from "./transcription-fixtures.mjs";
import { resolveHlsMediaPlaylist } from "./hls-media-playlist.mjs";
import { remuxHlsChunkBuffer } from "./hls-chunk-remux.mjs";

export async function probeMediaTranscriptionFixtureAudio({
  fixture,
  requestId,
}) {
  if (!fixture.playlistPath) {
    throw new Error(`Fixture ${fixture.id} is missing playlistPath`);
  }
  const resolvedSourceUrl = pathToFileURL(
    resolveFixturePath(fixture.playlistPath),
  ).toString();
  const { mediaPlaylistUrl, mediaPlaylistContents } =
    await resolveHlsMediaPlaylist({
      requestId,
      sourceUrl: resolvedSourceUrl,
    });
  const { initSegmentUrl, mediaDurationMs, segmentEntries } =
    parseRemoteHlsMediaPlaylist({
      mediaPlaylistContents,
      mediaPlaylistUrl,
    });

  if (segmentEntries.length === 0) {
    throw new Error("Fixture media playlist contains no segments");
  }

  const probeChunkEndMs = Math.max(1, Math.min(mediaDurationMs, 30_000));
  const { buffer, remuxDurationMs } = await remuxHlsChunkBuffer({
    chunk: {
      chunkIndex: 0,
      startMs: 0,
      endMs: probeChunkEndMs,
      cutReason: "fixture-audio-probe",
      targetBoundaryMs: probeChunkEndMs,
      estimatedBytes: null,
    },
    initSegmentUrl,
    mediaPlaylistUrl,
    requestId,
    segmentEntries,
  });

  if (buffer.length === 0) {
    throw new Error("Fixture audio probe generated an empty remux output");
  }

  return {
    mediaDurationMs,
    remuxDurationMs,
    segmentCount: segmentEntries.length,
    sourceUrl: resolvedSourceUrl,
  };
}
