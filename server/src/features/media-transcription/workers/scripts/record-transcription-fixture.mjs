#!/usr/bin/env node

import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Effect } from "effect";
import ffmpegStatic from "ffmpeg-static";
import { transcribeMediaUrlDirect } from "../media-url-transcription.mjs";
import { runBoundaryEffect } from "../boundary-effect.mjs";
import { attempt } from "../worker-effects.mjs";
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

async function fetchText(url) {
  const response = await fetchWithRetry(url);
  return await response.text();
}

async function fetchBinary(url) {
  const response = await fetchWithRetry(url);
  return Buffer.from(await response.arrayBuffer());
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

async function fetchWithRetry(url) {
  let attempt = 1;
  let lastError = null;

  while (attempt <= SOURCE_FETCH_MAX_ATTEMPTS) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return response;
      }

      if (
        RETRYABLE_SOURCE_FETCH_STATUSES.has(response.status) &&
        attempt < SOURCE_FETCH_MAX_ATTEMPTS
      ) {
        console.warn(
          `[fixture] retrying source fetch ${attempt}/${SOURCE_FETCH_MAX_ATTEMPTS} after status ${response.status}: ${url}`,
        );
        await new Promise((resolve) =>
          setTimeout(resolve, 200 * 2 ** (attempt - 1)),
        );
        attempt += 1;
        continue;
      }

      throw new Error(`Failed to fetch URL ${url} (status ${response.status})`);
    } catch (error) {
      lastError = error;
      if (
        isRetryableSourceFetchError(error) &&
        attempt < SOURCE_FETCH_MAX_ATTEMPTS
      ) {
        console.warn(
          `[fixture] retrying source fetch ${attempt}/${SOURCE_FETCH_MAX_ATTEMPTS} after transport failure: ${url}`,
        );
        await new Promise((resolve) =>
          setTimeout(resolve, 200 * 2 ** (attempt - 1)),
        );
        attempt += 1;
        continue;
      }
      throw error;
    }
  }

  throw lastError ?? new Error(`Failed to fetch URL ${url}`);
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
    console.log(`[fixture] downloading master playlist: ${args.url}`);
    sourceMasterContents = await fetchText(args.url);
    audioPlaylistUrl = resolveAudioPlaylistUrl({
      masterUrl: args.url,
      masterContents: sourceMasterContents,
      targetAudioBitrateBitsPerSecond: args.targetAudioBitrateBitsPerSecond,
    });

    console.log(`[fixture] selected audio playlist: ${audioPlaylistUrl}`);
    sourceAudioContents = await fetchText(audioPlaylistUrl);
    assetUrls = extractAudioAssetUrls(audioPlaylistUrl, sourceAudioContents);
    console.log(`[fixture] downloading audio assets: ${assetUrls.length}`);

    const localPathByAssetUrl = new Map();
    const downloadAsset = async (assetUrl, index) => {
      const parsedUrl = new URL(assetUrl);
      const ext = extname(parsedUrl.pathname) || ".bin";
      const fileName = `${String(index).padStart(4, "0")}${ext}`;
      const localRelativePath = `assets/${fileName}`;
      const localAbsolutePath = resolve(fixtureDir, localRelativePath);
      const bytes = await fetchBinary(assetUrl);
      await writeFile(localAbsolutePath, bytes);
      localPathByAssetUrl.set(assetUrl, localRelativePath);
    };
    await runBoundaryEffect(
      Effect.forEach(
        assetUrls,
        (assetUrl, index) => attempt(() => downloadAsset(assetUrl, index)),
        { concurrency: 8, discard: true },
      ),
    );

    const localAudioContents = rewriteAudioPlaylistContents({
      originalContents: sourceAudioContents,
      audioPlaylistUrl,
      localPathByAssetUrl,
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
