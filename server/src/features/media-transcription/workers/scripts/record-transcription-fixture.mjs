#!/usr/bin/env node

import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Effect } from "effect";
import ffmpegStatic from "ffmpeg-static";
import { transcribeMediaUrlDirect } from "../media-url-transcription.mjs";
import { runBoundaryEffect } from "../boundary-effect.mjs";
import { attempt, attemptSync, fetchResponse } from "../worker-effects.mjs";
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

const TARGET_AUDIO_BITRATE_BITS_PER_SECOND = 64 * 1024;
const SOURCE_FETCH_MAX_ATTEMPTS = 5;
const RETRYABLE_SOURCE_FETCH_STATUSES = new Set([
  408, 425, 429, 500, 502, 503, 504,
]);
const DEFAULT_SYNTHETIC_SEGMENT_DURATION_MS = 3_000;

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURE_ROOT_DIR = resolve(SCRIPT_DIR, "..", "test-fixtures");
const FIXTURE_MANIFEST_PATH = resolve(FIXTURE_ROOT_DIR, "manifest.json");

if (
  (!process.env.FFMPEG_BIN || process.env.FFMPEG_BIN.trim().length === 0) &&
  typeof ffmpegStatic === "string" &&
  ffmpegStatic.trim().length > 0
) {
  process.env.FFMPEG_BIN = ffmpegStatic.trim();
}

function inferFixtureIdFromUrl(url) {
  const parsed = new URL(url);
  const amplifyMatch = parsed.pathname.match(/amplify_video\/(\d+)/);
  if (amplifyMatch?.[1]) {
    return `twitter-${amplifyMatch[1]}`;
  }

  return `fixture-${Date.now()}`;
}

function parseArgs(argv) {
  const args = {
    fixtureId: null,
    groqApiKey: process.env.GROQ_API_KEY?.trim() || "",
    reuseAssets: true,
    keepLegacyAssets: false,
    targetAudioBitrateBitsPerSecond: TARGET_AUDIO_BITRATE_BITS_PER_SECOND,
    url: null,
  };

  for (let index = 2; index < argv.length; index += 1) {
    const current = argv[index];
    if (!current.startsWith("--")) {
      args.url = current;
      continue;
    }

    const [rawKey, inlineValue] = current.split("=", 2);
    const key = rawKey.trim();
    const value =
      inlineValue ?? (index + 1 < argv.length ? argv[index + 1] : undefined);
    if (inlineValue == null && value && !value.startsWith("--")) {
      index += 1;
    }

    if (key === "--fixture-id") {
      args.fixtureId = value?.trim() || null;
    }
    if (key === "--groq-api-key" && value) {
      args.groqApiKey = value.trim();
    }
    if (key === "--reuse-assets" && value) {
      args.reuseAssets = value.trim().toLowerCase() !== "false";
    }
    if (key === "--keep-legacy-assets" && value) {
      args.keepLegacyAssets = value.trim().toLowerCase() !== "false";
    }
    if (key === "--target-audio-bitrate" && value) {
      const parsed = Number.parseInt(value.trim(), 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        args.targetAudioBitrateBitsPerSecond = parsed;
      }
    }
  }

  if (!args.url || args.url.trim().length === 0) {
    throw new Error(
      "Missing source URL. Usage: node record-transcription-fixture.mjs <hls-url> [--fixture-id <id>]",
    );
  }

  if (!args.groqApiKey) {
    throw new Error("Missing GROQ_API_KEY (or pass --groq-api-key)");
  }

  return {
    ...args,
    fixtureId: args.fixtureId ?? inferFixtureIdFromUrl(args.url),
    url: args.url.trim(),
  };
}

async function pathExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function isRetryableSourceFetchError(error) {
  return (
    error instanceof TypeError ||
    (error instanceof Error &&
      (error.name === "AbortError" ||
        error.message.toLowerCase().includes("network") ||
        error.message.toLowerCase().includes("timed out")))
  );
}

const fetchSourceOnce = (url) =>
  fetchResponse(url).pipe(
    Effect.flatMap((response) =>
      response.ok
        ? Effect.succeed(response)
        : Effect.fail(
            Object.assign(
              new Error(
                `Failed to fetch URL ${url} (status ${response.status})`,
              ),
              { status: response.status },
            ),
          ),
    ),
  );

function describeRetryableFailure(error) {
  if (RETRYABLE_SOURCE_FETCH_STATUSES.has(error?.status)) {
    return `status ${error.status}`;
  }
  return isRetryableSourceFetchError(error) ? "transport failure" : null;
}

function fetchWithRetry(url, attemptNumber = 1) {
  return fetchSourceOnce(url).pipe(
    Effect.catch((error) => {
      const failure = describeRetryableFailure(error);
      if (!failure || attemptNumber >= SOURCE_FETCH_MAX_ATTEMPTS) {
        return Effect.fail(error);
      }
      console.warn(
        `[fixture] retrying source fetch ${attemptNumber}/${SOURCE_FETCH_MAX_ATTEMPTS} after ${failure}: ${url}`,
      );
      return Effect.sleep(200 * 2 ** (attemptNumber - 1)).pipe(
        Effect.andThen(fetchWithRetry(url, attemptNumber + 1)),
      );
    }),
  );
}

const fetchText = (url) =>
  fetchWithRetry(url).pipe(
    Effect.flatMap((response) => attempt(() => response.text())),
    Effect.scoped,
  );

const fetchBinary = (url) =>
  fetchWithRetry(url).pipe(
    Effect.flatMap((response) => attempt(() => response.arrayBuffer())),
    Effect.map((bytes) => Buffer.from(bytes)),
    Effect.scoped,
  );

/** Saves each audio file. Gives the local path of each source URL. */
function downloadAssets({ assetUrls, fixtureDir }) {
  return Effect.gen(function* () {
    const localPathByAssetUrl = new Map();
    yield* Effect.forEach(
      assetUrls,
      (assetUrl, index) =>
        Effect.gen(function* () {
          const ext = extname(new URL(assetUrl).pathname) || ".bin";
          const localPath = `assets/${String(index).padStart(4, "0")}${ext}`;
          const bytes = yield* fetchBinary(assetUrl);
          yield* attempt((signal) =>
            writeFile(resolve(fixtureDir, localPath), bytes, { signal }),
          );
          localPathByAssetUrl.set(assetUrl, localPath);
        }),
      { concurrency: 8, discard: true },
    );
    return localPathByAssetUrl;
  });
}

/** Downloads the playlists of the source and the audio files they name. */
function downloadSource({ args, fixtureDir }) {
  return Effect.gen(function* () {
    console.log(`[fixture] downloading master playlist: ${args.url}`);
    const sourceMasterContents = yield* fetchText(args.url);
    const audioPlaylistUrl = yield* attemptSync(() =>
      resolveAudioPlaylistUrl({
        masterUrl: args.url,
        masterContents: sourceMasterContents,
        targetAudioBitrateBitsPerSecond: args.targetAudioBitrateBitsPerSecond,
      }),
    );

    console.log(`[fixture] selected audio playlist: ${audioPlaylistUrl}`);
    const sourceAudioContents = yield* fetchText(audioPlaylistUrl);
    const assetUrls = yield* attemptSync(() =>
      extractAudioAssetUrls(audioPlaylistUrl, sourceAudioContents),
    );
    console.log(`[fixture] downloading audio assets: ${assetUrls.length}`);
    return {
      assetUrls,
      audioPlaylistUrl,
      localPathByAssetUrl: yield* downloadAssets({ assetUrls, fixtureDir }),
      sourceAudioContents,
      sourceMasterContents,
    };
  });
}

async function loadManifest() {
  try {
    const parsed = JSON.parse(await readFile(FIXTURE_MANIFEST_PATH, "utf8"));
    const fixtures = Array.isArray(parsed?.fixtures) ? parsed.fixtures : [];
    return {
      version: 1,
      fixtures: fixtures.filter((item) => item && typeof item === "object"),
    };
  } catch {
    return {
      version: 1,
      fixtures: [],
    };
  }
}

async function saveManifest(manifest) {
  await mkdir(FIXTURE_ROOT_DIR, { recursive: true });
  await writeFile(FIXTURE_MANIFEST_PATH, JSON.stringify(manifest, null, 2));
}

async function recordFixture() {
  const args = parseArgs(process.argv);
  const fixtureDir = resolve(FIXTURE_ROOT_DIR, args.fixtureId);
  const assetsDir = resolve(fixtureDir, "assets");
  await mkdir(assetsDir, { recursive: true });

  const sourceMetadataPath = resolve(fixtureDir, "fixture-source.json");
  const localMasterPlaylistPath = resolve(fixtureDir, "master.m3u8");
  const canReuseAssets =
    args.reuseAssets &&
    (await pathExists(localMasterPlaylistPath)) &&
    (await pathExists(sourceMetadataPath));

  let sourceMasterContents = "";
  let sourceAudioContents = "";
  let audioPlaylistUrl = "";
  let assetUrls = [];

  if (canReuseAssets) {
    try {
      const existingSourceMetadata = JSON.parse(
        await readFile(sourceMetadataPath, "utf8"),
      );
      if (existingSourceMetadata?.sourceUrl === args.url) {
        sourceMasterContents = await readFile(
          resolve(fixtureDir, "source-master.m3u8"),
          "utf8",
        );
        sourceAudioContents = await readFile(
          resolve(fixtureDir, "source-audio.m3u8"),
          "utf8",
        );
        audioPlaylistUrl = String(
          existingSourceMetadata.audioPlaylistUrl ?? "",
        );
        assetUrls = Array.isArray(existingSourceMetadata.audioAssetUrls)
          ? existingSourceMetadata.audioAssetUrls
          : [];
        console.log(`[fixture] reusing local assets for ${args.fixtureId}`);
      }
    } catch {
      // Fall through to full download when existing fixture files are incomplete.
    }
  }

  if (!audioPlaylistUrl) {
    const source = await runBoundaryEffect(
      downloadSource({ args, fixtureDir }),
    );
    ({
      assetUrls,
      audioPlaylistUrl,
      sourceAudioContents,
      sourceMasterContents,
    } = source);

    const localAudioContents = rewriteAudioPlaylistContents({
      originalContents: sourceAudioContents,
      audioPlaylistUrl,
      localPathByAssetUrl: source.localPathByAssetUrl,
    });
    const localMasterContents = [
      "#EXTM3U",
      "#EXT-X-VERSION:6",
      "#EXT-X-INDEPENDENT-SEGMENTS",
      '#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-fixture",AUTOSELECT=YES,URI="audio.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="mp4a.40.2",AUDIO="audio-fixture"',
      "audio.m3u8",
    ].join("\n");

    await writeFile(localMasterPlaylistPath, localMasterContents);
    await writeFile(resolve(fixtureDir, "audio.m3u8"), localAudioContents);
    await writeFile(
      resolve(fixtureDir, "source-master.m3u8"),
      sourceMasterContents,
    );
    await writeFile(
      resolve(fixtureDir, "source-audio.m3u8"),
      sourceAudioContents,
    );
    await writeFile(
      sourceMetadataPath,
      JSON.stringify(
        {
          audioAssetUrls: assetUrls,
          audioPlaylistUrl,
          targetAudioBitrateBitsPerSecond: args.targetAudioBitrateBitsPerSecond,
          sourceUrl: args.url,
        },
        null,
        2,
      ),
    );
  }

  console.log("[fixture] recording chunk-level transcription responses");
  const recordedChunkTranscriptions = [];
  const transcriptionBody = await runBoundaryEffect(
    transcribeMediaUrlDirect({
      chunkStrategy: {
        forceChunking: true,
        strategy: "fixture-capture",
      },
      groqApiKey: args.groqApiKey,
      maxAttempts: 3,
      maxConcurrency: 30,
      mediaUrl: pathToFileURL(localMasterPlaylistPath).toString(),
      minConcurrency: 6,
      onChunkTranscription: async (chunkEvent) => {
        recordedChunkTranscriptions.push({
          chunkIndex: chunkEvent.chunkIndex,
          contentType: chunkEvent.contentType,
          cutReason: chunkEvent.cutReason,
          endMs: chunkEvent.endMs,
          fileName: chunkEvent.fileName,
          response: chunkEvent.response,
          source: chunkEvent.source,
          startMs: chunkEvent.startMs,
        });
      },
      requestId: `fixture-record-${args.fixtureId}`,
    }),
  );

  await writeFile(
    resolve(fixtureDir, "transcription.json"),
    JSON.stringify(transcriptionBody, null, 2),
  );
  const orderedChunkTranscriptions = recordedChunkTranscriptions
    .slice()
    .sort((left, right) => left.chunkIndex - right.chunkIndex);
  const totalDurationMs = Math.max(
    0,
    ...orderedChunkTranscriptions.map((chunk) => Number(chunk.endMs ?? 0)),
  );
  await writeFile(
    resolve(fixtureDir, "chunk-transcriptions.json"),
    JSON.stringify(
      {
        version: 1,
        fixtureId: args.fixtureId,
        sourceUrl: args.url,
        chunkCount: orderedChunkTranscriptions.length,
        chunks: orderedChunkTranscriptions,
        capturedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  const silenceWindowsMs = buildSyntheticSilenceWindowsFromChunks(
    orderedChunkTranscriptions,
    totalDurationMs,
  );

  await writeFile(
    resolve(fixtureDir, "audio.m3u8"),
    buildSyntheticAudioPlaylist({
      segmentDurationMs: DEFAULT_SYNTHETIC_SEGMENT_DURATION_MS,
      silenceWindowsMs,
      totalDurationMs,
    }),
  );
  await writeFile(
    resolve(fixtureDir, "master.m3u8"),
    buildSyntheticMasterPlaylist(),
  );

  const manifest = await loadManifest();
  const fixtureManifestEntry = {
    id: args.fixtureId,
    sourceUrl: args.url,
    mode: "synthetic_hls",
    playlistPath: `${args.fixtureId}/master.m3u8`,
    syntheticHls: {
      segmentDurationMs: DEFAULT_SYNTHETIC_SEGMENT_DURATION_MS,
      totalDurationMs,
      silenceWindowsMs,
    },
    chunkTranscriptionsPath: `${args.fixtureId}/chunk-transcriptions.json`,
    responseStatus: 200,
    capturedAt: new Date().toISOString(),
  };
  const existingIndex = manifest.fixtures.findIndex(
    (fixture) => fixture.id === args.fixtureId,
  );
  if (existingIndex >= 0) {
    manifest.fixtures[existingIndex] = fixtureManifestEntry;
  } else {
    manifest.fixtures.push(fixtureManifestEntry);
  }
  await saveManifest(manifest);

  if (!args.keepLegacyAssets) {
    const legacyPaths = [
      resolve(fixtureDir, "assets"),
      resolve(fixtureDir, "source-audio.m3u8"),
      resolve(fixtureDir, "source-master.m3u8"),
      resolve(fixtureDir, "fixture-source.json"),
      resolve(fixtureDir, "transcription.json"),
    ];
    await Promise.all(
      legacyPaths.map((path) => rm(path, { recursive: true, force: true })),
    );
  }

  console.log(`[fixture] done: ${args.fixtureId}`);
  console.log(`[fixture] status: 200`);
  console.log(
    `[fixture] recorded chunk responses: ${orderedChunkTranscriptions.length}`,
  );
  console.log(`[fixture] manifest: ${FIXTURE_MANIFEST_PATH}`);
}

recordFixture().catch((error) => {
  console.error(error);
  process.exit(1);
});
