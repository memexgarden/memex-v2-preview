import { Effect } from "effect";
import { parseRemoteHlsMediaPlaylist } from "./hls-playlist.mjs";
import { pathToFileURL } from "node:url";
import { resolveFixturePath } from "./transcription-fixtures.mjs";
import { resolveHlsMediaPlaylist } from "./hls-media-playlist.mjs";
import { remuxHlsChunkBuffer } from "./hls-chunk-remux.mjs";
import { attemptSync } from "./worker-effects.mjs";

export function probeMediaTranscriptionFixtureAudio({ fixture, requestId }) {
  return Effect.gen(function* () {
    if (!fixture.playlistPath) {
      return yield* Effect.fail(
        new Error(`Fixture ${fixture.id} is missing playlistPath`),
      );
    }
    const resolvedSourceUrl = pathToFileURL(
      resolveFixturePath(fixture.playlistPath),
    ).toString();
    const { mediaPlaylistUrl, mediaPlaylistContents } =
      yield* resolveHlsMediaPlaylist({
        requestId,
        sourceUrl: resolvedSourceUrl,
      });
    const { initSegmentUrl, mediaDurationMs, segmentEntries } =
      yield* attemptSync(() =>
        parseRemoteHlsMediaPlaylist({
          mediaPlaylistContents,
          mediaPlaylistUrl,
        }),
      );

    if (segmentEntries.length === 0) {
      return yield* Effect.fail(
        new Error("Fixture media playlist contains no segments"),
      );
    }

    const probeChunkEndMs = Math.max(1, Math.min(mediaDurationMs, 30_000));
    const { buffer, remuxDurationMs } = yield* remuxHlsChunkBuffer({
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
      return yield* Effect.fail(
        new Error("Fixture audio probe generated an empty remux output"),
      );
    }

    return {
      mediaDurationMs,
      remuxDurationMs,
      segmentCount: segmentEntries.length,
      sourceUrl: resolvedSourceUrl,
    };
  });
}
