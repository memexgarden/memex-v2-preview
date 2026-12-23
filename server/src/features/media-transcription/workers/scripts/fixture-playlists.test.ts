import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SOURCE_MASTER_PLAYLIST } from "../test-media-transcription-server";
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
