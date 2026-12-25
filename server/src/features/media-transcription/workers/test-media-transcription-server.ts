import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ffmpegStatic from "ffmpeg-static";
import { vi } from "vitest";
import {
  createServer,
  type TranscriptionRequestHandlerOptions,
} from "./server.mjs";

export const SERVICE_TOKEN = "service-token";
// About nine minutes with one recorded chunk.
export const SHORT_FIXTURE_ID = "twitter-2037746665428516864";
// About 39 minutes with three recorded chunks.
export const MEDIUM_FIXTURE_ID = "twitter-2037163584556601344";

const FIXTURE_ROOT = fileURLToPath(
  new URL("./test-fixtures/", import.meta.url),
);

// The public master playlist behind the short fixture, as served on 2026-12-22.
export const SOURCE_MASTER_PLAYLIST = `#EXTM3U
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

export interface RecordedSegment {
  start: number;
  end: number;
  text: string;
}

export function readRecordedChunks(fixtureId: string) {
  const recorded = JSON.parse(
    readFileSync(
      join(FIXTURE_ROOT, fixtureId, "chunk-transcriptions.json"),
      "utf8",
    ),
  ) as {
    chunks: Array<{
      endMs: number;
      startMs: number;
      response: { text: string; segments: RecordedSegment[] };
    }>;
  };
  return recorded.chunks;
}

// The start of a recorded transcript, so that it fits a short test file.
export function readRecordedSpeech(maxEndSeconds: number) {
  return readRecordedChunks(MEDIUM_FIXTURE_ID)[0].response.segments.filter(
    (segment) => segment.end <= maxEndSeconds,
  );
}

export const joinSpeech = (segments: RecordedSegment[]) =>
  segments.map((segment) => segment.text.trim()).join(" ");

// The recordings have segment times only. A segment's words share its time
// evenly, and `speakerOf` gives the label that a diarizing provider adds.
function toWords(
  segments: RecordedSegment[],
  speakerOf: (segmentIndex: number) => number = () => 0,
) {
  return segments.flatMap((segment, segmentIndex) => {
    const texts = segment.text.trim().split(/\s+/);
    const wordSeconds = (segment.end - segment.start) / texts.length;
    return texts.map((text, wordIndex) => ({
      text,
      start: segment.start + wordIndex * wordSeconds,
      end: segment.start + (wordIndex + 1) * wordSeconds,
      speaker: speakerOf(segmentIndex),
    }));
  });
}

export function groqReply(segments: RecordedSegment[]) {
  return Response.json({
    text: joinSpeech(segments),
    segments,
    language: "English",
    duration: segments.at(-1)?.end ?? 0,
    words: toWords(segments).map(({ text, start, end }) => ({
      word: text,
      start,
      end,
    })),
  });
}

export function diarizedReply(
  segments: RecordedSegment[],
  speakerOf?: (segmentIndex: number) => number,
) {
  const words = toWords(segments, speakerOf);
  return Response.json({
    text: joinSpeech(segments),
    words: words.map((word) => ({
      ...word,
      type: "word",
      speaker_id: `speaker_${word.speaker}`,
    })),
    duration: words.at(-1)?.end ?? 0,
    language: "en",
    language_code: "en",
  });
}

export interface ProviderCall {
  body: BodyInit | null | undefined;
  headers: Headers;
  signal: AbortSignal | null | undefined;
  url: string;
}

export const formOf = (call: ProviderCall) => call.body as FormData;

/** Answers every outgoing fetch of the worker; local requests stay real. */
export function stubProviders(
  reply: (call: ProviderCall, index: number) => Response | Promise<Response>,
) {
  const realFetch = globalThis.fetch;
  const calls: ProviderCall[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (new URL(url).hostname === "127.0.0.1") {
      return realFetch(input, init);
    }
    const call = {
      body: init?.body,
      headers: new Headers(init?.headers),
      signal: init?.signal,
      url,
    };
    calls.push(call);
    return reply(call, calls.length - 1);
  });
  return calls;
}

async function listen(server: http.Server) {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return `127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function close(server: http.Server) {
  server.closeAllConnections();
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

export function stubWorkerEnvironment() {
  vi.stubEnv("FFMPEG_BIN", String(ffmpegStatic));
  vi.stubEnv("MEDIA_TRANSCRIPTION_SERVICE_TOKEN", SERVICE_TOKEN);
  vi.stubEnv("MEDIA_TRANSCRIPTION_SHARED_TOKEN", "");
  vi.stubEnv("MEDIA_TRANSCRIPTION_ENABLE_TEST_MODE", "");
  vi.stubEnv("GROQ_API_KEY", "groq-key");
  vi.stubEnv("XAI_API_KEY", "xai-key");
  vi.stubEnv("ELEVENLABS_API_KEY", "elevenlabs-key");
}

/** The worker's HTTP server on a free port, with failures collected. */
export async function startWorker(
  options: TranscriptionRequestHandlerOptions = {},
) {
  const failures: Array<{ error: unknown; requestId: string }> = [];
  const server = createServer({
    logger: { info: () => undefined },
    reportRequestError: (failure) => {
      failures.push(failure);
    },
    ...options,
  });
  const origin = `http://${await listen(server)}`;

  return {
    failures,
    origin,
    post: (
      path: string,
      body: unknown = {},
      headers: Record<string, string> = {},
      signal?: AbortSignal,
    ) =>
      fetch(`${origin}${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${SERVICE_TOKEN}`,
          "x-request-id": "request-1",
          ...headers,
        },
        body:
          body instanceof Uint8Array
            ? new Uint8Array(body)
            : JSON.stringify(body),
        signal,
      }),
    stop: () => close(server),
    stopWork: server.stopWork,
  };
}

/** The worker refuses private addresses unless the operator names the host. */
function allowPrivateHost(host: string) {
  const hosts = [process.env.MEMEX_OUTBOUND_PRIVATE_HOSTS, host];
  vi.stubEnv("MEMEX_OUTBOUND_PRIVATE_HOSTS", hosts.filter(Boolean).join(","));
}

/**
 * A host that never completes an answer: it sends nothing, or the headers and
 * the first byte. `openCount` tells how many callers still wait.
 */
export async function startStallingHost(answer: "none" | "first byte") {
  const requests: string[] = [];
  let openCount = 0;
  const server = http.createServer((request, response) => {
    requests.push(request.url ?? "/");
    openCount += 1;
    response.once("close", () => {
      openCount -= 1;
    });
    request.resume();
    if (answer === "none") return;
    response.writeHead(200, { "content-type": "application/octet-stream" });
    response.write("{");
  });
  const host = await listen(server);
  allowPrivateHost(host);
  return {
    openCount: () => openCount,
    origin: `http://${host}`,
    /** Gives a provider call to this host, with the signal of the caller. */
    reply: (call: ProviderCall) =>
      fetch(`http://${host}/provider`, {
        method: "POST",
        body: call.body,
        signal: call.signal,
      }),
    requests,
    stop: () => close(server),
  };
}

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * An ffmpeg that runs `script` and then hangs when its arguments contain
 * `argument`, or only at the first of these calls. Others get the real ffmpeg.
 */
export function stallFfmpeg(
  argument: string,
  { onlyFirst = false, script = ":" } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), "stalling-ffmpeg-"));
  const bin = join(directory, "ffmpeg");
  const pidFile = join(directory, "pids");
  writeFileSync(
    bin,
    `#!/bin/sh
case "$*" in
  *"${argument}"*)
    echo $$ >> "${pidFile}"
    if ${onlyFirst ? `[ "$(wc -l < "${pidFile}")" -le 1 ]` : "true"}; then
      ${script}
      exec sleep 600
    fi;;
esac
exec "${String(ffmpegStatic)}" "$@"
`,
    { mode: 0o755 },
  );
  vi.stubEnv("FFMPEG_BIN", bin);
  const readPids = () =>
    existsSync(pidFile)
      ? readFileSync(pidFile, "utf8").trim().split("\n").map(Number)
      : [];
  return {
    runningCount: () => readPids().filter(isRunning).length,
    startCount: () => readPids().length,
    stop: async () => {
      for (const pid of readPids().filter(isRunning)) process.kill(pid);
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

/** A temporary folder of the test alone, to see what the worker leaves. */
export function useOwnTempFolder() {
  const directory = mkdtempSync(join(tmpdir(), "media-transcription-temp-"));
  vi.stubEnv("TMPDIR", directory);
  return {
    list: () => readdirSync(directory),
    stop: async () => rmSync(directory, { recursive: true, force: true }),
  };
}

/** A media host with the fixtures and files that a test adds. */
export async function startMediaHost(
  files: Record<string, { body: Buffer | string; contentType: string }> = {},
) {
  const requests: string[] = [];
  const server = http.createServer(async (request, response) => {
    const path = new URL(request.url ?? "/", "http://media.test").pathname;
    requests.push(path);
    const file = files[path];
    const body = file
      ? Buffer.from(file.body)
      : await readFile(join(FIXTURE_ROOT, path)).catch(() => null);
    if (!body) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "content-length": body.length,
      ...(file ? { "content-type": file.contentType } : {}),
    });
    response.end(request.method === "HEAD" ? undefined : body);
  });
  const host = await listen(server);
  allowPrivateHost(host);
  return { origin: `http://${host}`, requests, stop: () => close(server) };
}

/** An audio file with the first seconds of the short fixture. */
export function buildAudioFile(
  durationSeconds: number,
  format: "m4a" | "mp3" | "wav" = "m4a",
) {
  const directory = mkdtempSync(join(tmpdir(), "media-transcription-test-"));
  try {
    const outputPath = join(directory, `audio.${format}`);
    execFileSync(String(ffmpegStatic), [
      "-loglevel",
      "error",
      "-allowed_extensions",
      "ALL",
      "-i",
      join(FIXTURE_ROOT, SHORT_FIXTURE_ID, "audio.m3u8"),
      "-t",
      String(durationSeconds),
      ...(format === "m4a" ? ["-c", "copy"] : []),
      outputPath,
    ]);
    return readFileSync(outputPath);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
