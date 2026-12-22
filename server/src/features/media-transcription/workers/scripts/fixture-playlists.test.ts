import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import manifest from "../test-fixtures/manifest.json";
import {
  extractAudioAssetUrls,
  resolveAudioPlaylistUrl,
  rewriteAudioPlaylistContents,
} from "./fixture-source-playlists.mjs";
import {
  buildSyntheticAudioPlaylist,
  buildSyntheticMasterPlaylist,
  buildSyntheticSilenceWindowsFromChunks,
} from "./fixture-synthetic-hls.mjs";

const FIXTURE_ROOT_URL = new URL("../test-fixtures/", import.meta.url);

// The public master playlist behind the first fixture, as served on 2026-12-22.
const SOURCE_MASTER_PLAYLIST = `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-32000",AUTOSELECT=YES,URI="/amplify_video/2037746665428516864/pl/mp4a/32000/jsPGl6QthXXWXZOp.m3u8"
#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-64000",AUTOSELECT=YES,URI="/amplify_video/2037746665428516864/pl/mp4a/64000/l9RUFs8K53cCO96C.m3u8"
#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-128000",AUTOSELECT=YES,URI="/amplify_video/2037746665428516864/pl/mp4a/128000/eRUyyob_nxbiDtrs.m3u8"

#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=78006,BANDWIDTH=205506,RESOLUTION=540x270,CODECS="mp4a.40.2,avc1.4D4015",AUDIO="audio-32000"
/amplify_video/2037746665428516864/pl/avc1/540x270/v8tj0PSxrKFwJp7L.m3u8
#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=191616,BANDWIDTH=587024,RESOLUTION=720x360,CODECS="mp4a.40.2,avc1.4D401E",AUDIO="audio-64000"
/amplify_video/2037746665428516864/pl/avc1/720x360/_iLogPAJeqHiOIi-.m3u8
#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=496423,BANDWIDTH=1656407,RESOLUTION=1440x720,CODECS="mp4a.40.2,avc1.640020",AUDIO="audio-128000"
/amplify_video/2037746665428516864/pl/avc1/1440x720/rlVw-Zm6Fyax9hKN.m3u8
#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=712309,BANDWIDTH=2540787,RESOLUTION=1920x960,CODECS="mp4a.40.2,avc1.640032",AUDIO="audio-128000"
/amplify_video/2037746665428516864/pl/avc1/1920x960/_CJHAE5gFSa6P_1Z.m3u8`;

function readFixture(relativePath: string) {
  return readFile(
    fileURLToPath(new URL(relativePath, FIXTURE_ROOT_URL)),
    "utf8",
  );
}

describe("transcription fixture playlists", () => {
  // The committed fixtures come from recordings of real videos, so each one
  // must come out of the same functions that the recorder runs.
  it.each(manifest.fixtures)("builds the playlists of $id", async (fixture) => {
    const { segmentDurationMs, silenceWindowsMs, totalDurationMs } =
      fixture.syntheticHls;
    const recorded = JSON.parse(
      await readFixture(fixture.chunkTranscriptionsPath),
    ) as { chunks: Array<{ endMs: number }> };

    expect(
      buildSyntheticSilenceWindowsFromChunks(recorded.chunks, totalDurationMs),
    ).toEqual(silenceWindowsMs);
    expect(
      buildSyntheticAudioPlaylist({
        segmentDurationMs,
        silenceWindowsMs,
        totalDurationMs,
      }),
    ).toBe((await readFixture(`${fixture.id}/audio.m3u8`)).trimEnd());
    expect(buildSyntheticMasterPlaylist()).toBe(
      (await readFixture(fixture.playlistPath)).trimEnd(),
    );
  });

  it("picks the audio rendition closest to the wanted bitrate", () => {
    const masterUrl = manifest.fixtures[0].sourceUrl;
    const resolveFor = (targetAudioBitrateBitsPerSecond: number) =>
      resolveAudioPlaylistUrl({
        masterUrl,
        masterContents: SOURCE_MASTER_PLAYLIST,
        targetAudioBitrateBitsPerSecond,
      });

    const audioRoot =
      "https://video.twimg.com/amplify_video/2037746665428516864/pl/mp4a";
    expect(resolveFor(64 * 1024)).toBe(
      `${audioRoot}/64000/l9RUFs8K53cCO96C.m3u8`,
    );
    expect(resolveFor(32_000)).toBe(`${audioRoot}/32000/jsPGl6QthXXWXZOp.m3u8`);
    expect(resolveFor(128_000)).toBe(
      `${audioRoot}/128000/eRUyyob_nxbiDtrs.m3u8`,
    );
    // Both neighbours are equally far away: the smaller one wins.
    expect(resolveFor(96_000)).toBe(`${audioRoot}/64000/l9RUFs8K53cCO96C.m3u8`);
  });

  it("finds the audio playlist and its files from a master playlist", async () => {
    const fixture = manifest.fixtures[1];
    const masterUrl = new URL(
      fixture.playlistPath,
      FIXTURE_ROOT_URL,
    ).toString();
    const audioPlaylistUrl = resolveAudioPlaylistUrl({
      masterUrl,
      masterContents: await readFixture(fixture.playlistPath),
      targetAudioBitrateBitsPerSecond: 64_000,
    });
    expect(audioPlaylistUrl).toBe(
      new URL(`${fixture.id}/audio.m3u8`, FIXTURE_ROOT_URL).toString(),
    );

    const audioContents = await readFixture(`${fixture.id}/audio.m3u8`);
    // A media playlist is its own audio playlist.
    expect(
      resolveAudioPlaylistUrl({
        masterUrl: audioPlaylistUrl,
        masterContents: audioContents,
        targetAudioBitrateBitsPerSecond: 64_000,
      }),
    ).toBe(audioPlaylistUrl);
    expect(extractAudioAssetUrls(audioPlaylistUrl, audioContents)).toEqual(
      ["init.mp4", "sound.m4s", "silence.m4s"].map((name) =>
        new URL(`primitives/${name}`, FIXTURE_ROOT_URL).toString(),
      ),
    );
  });

  it("points a playlist at the local copies of its files", async () => {
    const fixture = manifest.fixtures[1];
    const originalContents = await readFixture(`${fixture.id}/audio.m3u8`);
    const audioPlaylistUrl = new URL(
      `${fixture.id}/audio.m3u8`,
      FIXTURE_ROOT_URL,
    ).toString();
    const localPathByAssetUrl = new Map(
      ["init.mp4", "sound.m4s"].map((name) => [
        new URL(`primitives/${name}`, FIXTURE_ROOT_URL).toString(),
        `segments\\${name}`,
      ]),
    );

    expect(
      rewriteAudioPlaylistContents({
        originalContents,
        audioPlaylistUrl,
        localPathByAssetUrl,
      }),
    ).toBe(
      originalContents
        .replaceAll("../primitives/init.mp4", "segments/init.mp4")
        .replaceAll("../primitives/sound.m4s", "segments\\sound.m4s"),
    );
  });
});
