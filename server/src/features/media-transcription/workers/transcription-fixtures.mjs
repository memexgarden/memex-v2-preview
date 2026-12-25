import { Effect } from "effect";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isRecord } from "./request-values.mjs";
import { attempt, attemptSync } from "./worker-effects.mjs";

const MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH = fileURLToPath(
  new URL("./test-fixtures", import.meta.url),
);
const MEDIA_TRANSCRIPTION_TEST_FIXTURE_MANIFEST_PATH = resolve(
  MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH,
  "manifest.json",
);
const SYNTHETIC_FIXTURE_DEFAULT_SEGMENT_DURATION_MS = 3_000;
let cachedMediaTranscriptionFixtureManifest = null;

function normalizeComparableUrl(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    return "";
  }

  try {
    const parsed = new URL(value.trim());
    parsed.hash = "";
    parsed.search = "";
    return parsed.toString();
  } catch {
    return value.trim();
  }
}

export function isMediaTranscriptionTestModeEnabled() {
  return process.env.MEDIA_TRANSCRIPTION_ENABLE_TEST_MODE === "true";
}

export function parsePublicTranscriptionTestMode(value) {
  if (!isRecord(value)) {
    return null;
  }

  if (value.enabled !== true) {
    return null;
  }

  const fixtureId =
    typeof value.fixtureId === "string" && value.fixtureId.trim().length > 0
      ? value.fixtureId.trim()
      : null;

  return {
    enabled: true,
    fixtureId,
    validateAudioProbe:
      typeof value.validateAudioProbe === "boolean"
        ? value.validateAudioProbe
        : true,
  };
}

export function resolveFixturePath(relativePath) {
  if (typeof relativePath !== "string" || relativePath.trim().length === 0) {
    throw new Error("Fixture path must be a non-empty string");
  }

  const absolutePath = resolve(
    MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH,
    relativePath,
  );
  const rootWithTrailingSlash =
    MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH.endsWith("/")
      ? MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH
      : `${MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH}/`;

  if (!absolutePath.startsWith(rootWithTrailingSlash)) {
    throw new Error(`Fixture path escapes root: ${relativePath}`);
  }

  return absolutePath;
}

function normalizeSyntheticHlsSilenceWindows(rawWindows, totalDurationMs) {
  if (!Array.isArray(rawWindows)) {
    return [];
  }

  return rawWindows
    .map((windowValue) => {
      if (!Array.isArray(windowValue) || windowValue.length !== 2) {
        return null;
      }

      const rawStart = Number(windowValue[0]);
      const rawEnd = Number(windowValue[1]);
      if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) {
        return null;
      }

      const startMs = Math.max(0, Math.min(rawStart, totalDurationMs));
      const endMs = Math.max(0, Math.min(rawEnd, totalDurationMs));
      if (endMs <= startMs) {
        return null;
      }

      return [Math.round(startMs), Math.round(endMs)];
    })
    .filter(Boolean)
    .sort((left, right) => left[0] - right[0]);
}

function normalizeSyntheticHlsFixtureSpec(rawSpec) {
  if (!isRecord(rawSpec)) {
    return null;
  }

  const segmentDurationMs = Number.parseInt(
    String(rawSpec.segmentDurationMs ?? ""),
    10,
  );
  const totalDurationMs = Number.parseInt(
    String(rawSpec.totalDurationMs ?? ""),
    10,
  );
  if (!Number.isFinite(totalDurationMs) || totalDurationMs <= 0) {
    return null;
  }

  return {
    segmentDurationMs:
      Number.isFinite(segmentDurationMs) && segmentDurationMs > 0
        ? segmentDurationMs
        : SYNTHETIC_FIXTURE_DEFAULT_SEGMENT_DURATION_MS,
    totalDurationMs,
    silenceWindowsMs: normalizeSyntheticHlsSilenceWindows(
      rawSpec.silenceWindowsMs,
      totalDurationMs,
    ),
  };
}

/** Reads a JSON file of the fixtures and gives its content to `parse`. */
function readFixtureJson(findPath, parse) {
  return Effect.gen(function* () {
    const path = yield* attemptSync(findPath);
    const contents = yield* attempt((signal) =>
      readFile(path, { encoding: "utf8", signal }),
    );
    return yield* attemptSync(() => parse(JSON.parse(contents)));
  });
}

const loadMediaTranscriptionFixtureManifest = Effect.gen(function* () {
  cachedMediaTranscriptionFixtureManifest ??= yield* readFixtureJson(
    () => MEDIA_TRANSCRIPTION_TEST_FIXTURE_MANIFEST_PATH,
    normalizeFixtureManifest,
  );
  return cachedMediaTranscriptionFixtureManifest;
});

function normalizeFixtureManifest(payload) {
  const fixtures = Array.isArray(payload?.fixtures) ? payload.fixtures : [];
  const normalizedFixtures = fixtures
    .filter((fixture) => isRecord(fixture))
    .map((fixture) => {
      const mode =
        fixture.mode === "synthetic_hls"
          ? "synthetic_hls"
          : fixture.mode === "recorded_response"
            ? "recorded_response"
            : "recorded_hls";
      if (
        typeof fixture.id !== "string" ||
        fixture.id.trim().length === 0 ||
        typeof fixture.sourceUrl !== "string" ||
        fixture.sourceUrl.trim().length === 0
      ) {
        return null;
      }

      const playlistPath =
        typeof fixture.playlistPath === "string" &&
        fixture.playlistPath.trim().length > 0
          ? fixture.playlistPath.trim()
          : null;
      const syntheticHls =
        mode === "synthetic_hls"
          ? normalizeSyntheticHlsFixtureSpec(
              isRecord(fixture.syntheticHls)
                ? fixture.syntheticHls
                : fixture.synthetic,
            )
          : null;
      if (mode === "recorded_hls" && !playlistPath) {
        return null;
      }
      if (
        mode === "recorded_response" &&
        (typeof fixture.responsePath !== "string" ||
          fixture.responsePath.trim().length === 0)
      ) {
        return null;
      }
      if (mode === "synthetic_hls" && !playlistPath) {
        return null;
      }
      if (mode === "synthetic_hls" && !syntheticHls) {
        return null;
      }

      return {
        id: fixture.id.trim(),
        sourceUrl: fixture.sourceUrl.trim(),
        mode,
        playlistPath,
        syntheticHls,
        chunkTranscriptionsPath:
          typeof fixture.chunkTranscriptionsPath === "string" &&
          fixture.chunkTranscriptionsPath.trim().length > 0
            ? fixture.chunkTranscriptionsPath.trim()
            : null,
        responsePath:
          typeof fixture.responsePath === "string" &&
          fixture.responsePath.trim().length > 0
            ? fixture.responsePath.trim()
            : null,
        responseStatus:
          Number.isInteger(fixture.responseStatus) &&
          fixture.responseStatus >= 100 &&
          fixture.responseStatus <= 599
            ? fixture.responseStatus
            : 200,
      };
    })
    .filter(Boolean);

  return { fixtures: normalizedFixtures };
}

export function resolveMediaTranscriptionFixture({
  fixtureId = null,
  mediaUrl = null,
}) {
  return Effect.map(loadMediaTranscriptionFixtureManifest, ({ fixtures }) => {
    const normalizedMediaUrl = normalizeComparableUrl(mediaUrl);

    return (
      fixtures.find((fixture) => {
        if (fixtureId && fixture.id !== fixtureId) {
          return false;
        }

        if (normalizedMediaUrl.length === 0) {
          return true;
        }

        return (
          normalizeComparableUrl(fixture.sourceUrl) === normalizedMediaUrl ||
          fixture.sourceUrl === mediaUrl
        );
      }) ?? null
    );
  });
}

function resolveRequiredFixturePath(fixture, pathName) {
  const path = fixture[pathName];
  if (typeof path !== "string" || path.trim().length === 0) {
    throw new Error(`Fixture ${fixture.id} is missing ${pathName}`);
  }
  return resolveFixturePath(path);
}

export function loadMediaTranscriptionFixtureResponse(fixture) {
  return readFixtureJson(
    () => resolveRequiredFixturePath(fixture, "responsePath"),
    (payload) => {
      const responsePayload = isRecord(payload?.response)
        ? payload.response
        : payload;
      if (!isRecord(responsePayload)) {
        throw new Error(`Fixture ${fixture.id} response must be an object`);
      }

      return responsePayload;
    },
  );
}

function normalizeFixtureChunkResponse(value) {
  if (!isRecord(value)) {
    throw new Error("Chunk fixture response must be an object");
  }

  const rawSegments = Array.isArray(value.segments) ? value.segments : [];
  const normalizedSegments = rawSegments
    .filter((segment) => isRecord(segment))
    .map((segment) => ({
      start:
        typeof segment.start === "number" && Number.isFinite(segment.start)
          ? segment.start
          : 0,
      end:
        typeof segment.end === "number" && Number.isFinite(segment.end)
          ? segment.end
          : 0,
      text: typeof segment.text === "string" ? segment.text : "",
    }));

  const rawInfo = isRecord(value.transcription_info)
    ? value.transcription_info
    : {};

  const language =
    typeof rawInfo.language === "string" && rawInfo.language.trim().length > 0
      ? rawInfo.language.trim()
      : typeof value.language === "string" && value.language.trim().length > 0
        ? value.language.trim()
        : undefined;
  const duration =
    typeof rawInfo.duration === "number" && Number.isFinite(rawInfo.duration)
      ? rawInfo.duration
      : typeof value.duration === "number" && Number.isFinite(value.duration)
        ? value.duration
        : undefined;
  const durationAfterVad =
    typeof rawInfo.duration_after_vad === "number" &&
    Number.isFinite(rawInfo.duration_after_vad)
      ? rawInfo.duration_after_vad
      : undefined;

  return {
    text: typeof value.text === "string" ? value.text : "",
    segments: normalizedSegments,
    transcription_info: {
      language,
      duration,
      duration_after_vad: durationAfterVad,
    },
  };
}

export function loadMediaTranscriptionFixtureChunkResponses(fixture) {
  return readFixtureJson(
    () => resolveRequiredFixturePath(fixture, "chunkTranscriptionsPath"),
    (payload) => normalizeFixtureChunkResponses(fixture, payload),
  );
}

function normalizeFixtureChunkResponses(fixture, payload) {
  const chunkEntries = Array.isArray(payload?.chunks) ? payload.chunks : [];
  if (chunkEntries.length === 0) {
    throw new Error(`Fixture ${fixture.id} has no chunk transcription entries`);
  }

  const byChunkIndex = new Map();
  const normalizedChunks = chunkEntries.map((entry) => {
    if (!isRecord(entry)) {
      throw new Error(`Fixture ${fixture.id} chunk entry must be an object`);
    }

    const chunkIndex = Number.parseInt(String(entry.chunkIndex), 10);
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
      throw new Error(
        `Fixture ${fixture.id} has invalid chunkIndex: ${String(entry.chunkIndex)}`,
      );
    }

    if (byChunkIndex.has(chunkIndex)) {
      throw new Error(
        `Fixture ${fixture.id} has duplicate chunkIndex: ${chunkIndex}`,
      );
    }

    const normalized = {
      chunkIndex,
      startMs:
        typeof entry.startMs === "number" && Number.isFinite(entry.startMs)
          ? entry.startMs
          : null,
      endMs:
        typeof entry.endMs === "number" && Number.isFinite(entry.endMs)
          ? entry.endMs
          : null,
      cutReason:
        typeof entry.cutReason === "string" && entry.cutReason.trim().length > 0
          ? entry.cutReason.trim()
          : null,
      contentType:
        typeof entry.contentType === "string" &&
        entry.contentType.trim().length > 0
          ? entry.contentType.trim()
          : null,
      fileName:
        typeof entry.fileName === "string" && entry.fileName.trim().length > 0
          ? entry.fileName.trim()
          : null,
      response: normalizeFixtureChunkResponse(entry.response),
    };

    byChunkIndex.set(chunkIndex, normalized);
    return normalized;
  });

  return {
    fixtureId: fixture.id,
    byChunkIndex,
    chunks: normalizedChunks,
  };
}

export function isFixtureFileUrl(url) {
  if (!isMediaTranscriptionTestModeEnabled()) {
    return false;
  }

  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "file:" &&
      fileURLToPath(parsed).startsWith(
        `${MEDIA_TRANSCRIPTION_TEST_FIXTURE_ROOT_PATH.replace(/[\\/]+$/, "")}${sep}`,
      )
    );
  } catch {
    return false;
  }
}
