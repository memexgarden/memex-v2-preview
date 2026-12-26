import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureFfmpegAvailable } from "./server.mjs";
import {
  SHORT_FIXTURE_ID,
  startMediaHost,
  startWorker,
  stubWorkerEnvironment,
} from "./test-media-transcription-server";
import { GroqUpstreamError } from "./worker-errors.mjs";

const PHOTO = readFileSync(
  fileURLToPath(
    new URL(
      "../../../../../common/src/features/testing/instagram-assets/post-DaOJhJIklSi-image-3.jpg",
      import.meta.url,
    ),
  ),
);

const PROTECTED_ROUTES = [
  "/__diag-ffmpeg",
  "/convert-remote-image-to-webp",
  "/convert-image-to-webp",
  "/transcribe",
  "/__diag-xai-file-stt",
  "/__diag-xai-chunked-file-stt",
  "/__diag-groq-probe",
  "/start-session",
  "/next-chunk",
  "/upload-session-source",
  "/transcribe-session",
  "/close-session",
];

// The session routes answer an unauthorized request without its id.
const ROUTES_WITH_REQUEST_ID = new Set(PROTECTED_ROUTES.slice(0, 6));

const stops: Array<() => Promise<void>> = [];
const start: typeof startWorker = async (options) => {
  const worker = await startWorker(options);
  stops.push(worker.stop);
  return worker;
};

beforeEach(stubWorkerEnvironment);

afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("media transcription server access", () => {
  it("answers a health check, a preflight and an unknown path", async () => {
    const worker = await start();

    const ping = await fetch(`${worker.origin}/ping`);
    expect(ping.status).toBe(200);
    expect(await ping.json()).toEqual({ ok: true });

    const preflight = await fetch(`${worker.origin}/transcribe`, {
      method: "OPTIONS",
      headers: { origin: "https://memex.garden" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(
      "https://memex.garden",
    );
    expect(preflight.headers.get("vary")).toBe("origin");

    for (const response of [
      await worker.post("/unknown"),
      await fetch(`${worker.origin}/transcribe`),
    ]) {
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "Not found" });
    }
  });

  it.each(PROTECTED_ROUTES)(
    "requires the service token on %s",
    async (path) => {
      const worker = await start();
      const requestId = ROUTES_WITH_REQUEST_ID.has(path)
        ? { requestId: "request-1" }
        : {};

      const unauthorized = await worker.post(path, {}, { authorization: "" });
      expect(unauthorized.status).toBe(401);
      expect(await unauthorized.json()).toEqual({
        error: "Unauthorized",
        ...requestId,
      });

      vi.stubEnv("MEDIA_TRANSCRIPTION_SERVICE_TOKEN", "");
      const unconfigured = await worker.post(path);
      expect(unconfigured.status).toBe(500);
      expect(await unconfigured.json()).toEqual({
        error: "Missing MEDIA_TRANSCRIPTION_SERVICE_TOKEN configuration",
        ...requestId,
      });
    },
  );

  it("reports an unexpected failure and answers with a general error", async () => {
    const worker = await start();
    const response = await fetch(`${worker.origin}/transcribe`, {
      method: "POST",
      headers: { authorization: "Bearer service-token", "x-request-id": "r2" },
      body: "{",
    });

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Media transcription request failed",
      requestId: "r2",
    });
    expect(worker.failures).toEqual([
      { error: expect.any(SyntaxError), requestId: "r2" },
    ]);
  });

  it("finds the ffmpeg binary", async () => {
    await expect(ensureFfmpegAvailable()).resolves.toBeUndefined();
    const worker = await start();
    const diagnostics = await (await worker.post("/__diag-ffmpeg")).json();
    expect(diagnostics.runtime.ffmpegBin).toBe(process.env.FFMPEG_BIN);
    expect(diagnostics.probes[0]).toMatchObject({ ok: true, code: 0 });
    expect(diagnostics.probes[0].stdoutSnippet).toMatch(/^ffmpeg version/);

    vi.stubEnv("FFMPEG_BIN", "/does/not/exist");
    await expect(ensureFfmpegAvailable()).rejects.toThrow(
      "ffmpeg-availability-check",
    );
  });
});

describe("transcription requests", () => {
  it("explains a request that it cannot serve", async () => {
    const worker = await start();
    const url = "https://video.twimg.com/audio.m4a";
    const upload = { mediaBase64: "AAAA", mimeType: "audio/mp4" };
    const cases: Array<[object, number, string]> = [
      [{}, 400, "Missing url or mediaBase64"],
      [
        { url, provider: "whisper" },
        400,
        'Unsupported transcriptionProvider "whisper"',
      ],
      [
        { url, provider: "groq", speakerId: true },
        400,
        "Groq transcription does not support speaker identification",
      ],
      [
        { ...upload, provider: "groq", speakerId: true },
        400,
        "Groq transcription does not support speaker identification",
      ],
      [
        { ...upload, provider: "xai" },
        400,
        "xAI transcription is not supported for uploaded media bytes on the local container endpoint",
      ],
      [
        { testMode: { enabled: true, fixtureId: SHORT_FIXTURE_ID } },
        403,
        "Media transcription test mode is disabled",
      ],
    ];
    for (const [body, status, error] of cases) {
      const response = await worker.post("/transcribe", body);
      expect(response.status).toBe(status);
      expect(response.headers.get("x-request-id")).toBe("request-1");
      expect(await response.json()).toEqual({ error, requestId: "request-1" });
    }
  });

  it("names the provider key that is missing", async () => {
    const worker = await start();
    for (const name of [
      "GROQ_API_KEY",
      "XAI_API_KEY",
      "ELEVENLABS_API_KEY",
    ] as const) {
      vi.stubEnv(name, "");
      const response = await worker.post("/transcribe", {
        url: "https://video.twimg.com/audio.m4a",
        provider: name.split("_")[0].toLowerCase(),
      });
      expect(response.status).toBe(500);
      expect((await response.json()).error).toBe(
        `Missing ${name} configuration`,
      );
    }
  });

  it("hands the request's limits and media type to the transcription", async () => {
    const transcribeMediaUrlDirect = vi.fn(async () => ({ text: "" }));
    const logger = { info: () => undefined };
    const worker = await start({ logger, transcribeMediaUrlDirect });
    const url = "https://video.twimg.com/audio.m4a";

    await worker.post(
      "/transcribe",
      { url: ` ${url} `, mediaMimeType: "video/webm" },
      { "x-groq-max-concurrency": "4", "x-groq-max-attempts": "2" },
    );
    await worker.post("/transcribe", { url });

    expect(transcribeMediaUrlDirect.mock.calls).toMatchObject([
      [
        {
          mediaUrl: url,
          mediaMimeType: "video/webm",
          forceTranscode: true,
          groqApiKey: "groq-key",
          logger,
          maxAttempts: 2,
          maxConcurrency: 4,
          minConcurrency: 4,
          requestId: "request-1",
        },
      ],
      [
        {
          mediaUrl: url,
          mediaMimeType: null,
          maxAttempts: 3,
          maxConcurrency: 30,
          minConcurrency: 6,
        },
      ],
    ]);
  });

  it("maps the failures of a transcription to responses", async () => {
    let failure: unknown;
    const worker = await start({
      transcribeMediaUrlDirect: async () => {
        throw failure;
      },
    });
    const transcribe = () =>
      worker.post("/transcribe", { url: "https://video.twimg.com/a.m4a" });

    failure = new GroqUpstreamError(
      429,
      '{"error":{"message":"Rate limit reached"}}',
      "groq-1",
      "fra",
      "ray-1",
    );
    const limited = await transcribe();
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({
      error: "Groq refused the transcription with status 429",
      requestId: "request-1",
    });
    expect(limited.headers.get("x-upstream-request-id")).toBe("groq-1");
    expect(limited.headers.get("x-upstream-region")).toBe("fra");
    expect(limited.headers.get("x-upstream-cf-ray")).toBe("ray-1");

    failure = new GroqUpstreamError(502, "Bad gateway");
    const unreachable = await transcribe();
    expect(unreachable.status).toBe(502);
    expect(await unreachable.json()).toEqual({
      error: "Groq refused the transcription with status 502",
      requestId: "request-1",
    });

    failure = new Error("Stream map '0:a:0' matches no streams.");
    const silent = await transcribe();
    expect(silent.status).toBe(422);
    expect(await silent.json()).toEqual({
      error: "Missing audio stream",
      code: "MISSING_AUDIO_STREAM",
      requestId: "request-1",
    });

    failure = new Error("session-zero-transcribable-chunks: none");
    const empty = await transcribe();
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({
      text: "",
      segments: [],
      transcription_info: { duration: 0 },
    });

    expect(worker.failures).toEqual([]);
    failure = new Error("Unexpected");
    expect((await transcribe()).status).toBe(500);
    expect(worker.failures).toEqual([
      { error: failure, requestId: "request-1" },
    ]);
  });

  it.each([
    "http://127.0.0.1/audio.m4a",
    "http://[::1]/audio.m4a",
    "http://169.254.169.254/latest/meta-data",
    "http://metadata.google.internal/audio.m4a",
    "https://93.184.215.14:8443/audio.m4a",
    "https://user:password@93.184.215.14/audio.m4a",
    "file:///etc/passwd",
  ])("refuses to open %s", async (url) => {
    const worker = await start();
    const response = await worker.post(
      "/transcribe",
      { url },
      { "x-groq-max-attempts": "1" },
    );
    expect(response.status).toBe(500);
    expect(String(worker.failures[0].error)).toContain(
      "Blocked remote media URL",
    );
  });
});

describe("image conversion", () => {
  it("converts an uploaded image to a smaller WebP file", async () => {
    const worker = await start();
    const response = await worker.post(
      "/convert-image-to-webp?maxWidth=200&quality=60",
      PHOTO,
    );
    const converted = Buffer.from(await response.arrayBuffer());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("x-webp-quality")).toBe("60");
    expect(response.headers.get("x-image-input-bytes")).toBe(
      String(PHOTO.length),
    );
    expect(response.headers.get("x-image-output-bytes")).toBe(
      String(converted.length),
    );
    expect(converted.subarray(0, 4).toString()).toBe("RIFF");
    expect(converted.subarray(8, 12).toString()).toBe("WEBP");
    // The lossy frame header holds the width in 14 bits.
    expect(converted.subarray(12, 16).toString()).toBe("VP8 ");
    expect(converted.readUInt16LE(26) & 0x3fff).toBe(200);
  });

  it("explains an image that it cannot convert", async () => {
    const worker = await start();
    const missing = await worker.post(
      "/convert-image-to-webp",
      new Uint8Array(),
    );
    expect(missing.status).toBe(400);
    expect((await missing.json()).error).toBe("Missing image body");

    const text = await worker.post(
      "/convert-image-to-webp",
      new TextEncoder().encode("#EXTM3U"),
    );
    expect(text.status).toBe(422);
    expect((await text.json()).error).toContain("image-to-webp: ffmpeg exited");
  });

  it("converts a remote image into the signed upload URL", async () => {
    const uploads: Array<{
      body: Buffer;
      headers: http.IncomingHttpHeaders;
      url?: string;
    }> = [];
    let uploadStatus = 200;
    const storage = http.createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      uploads.push({
        body: Buffer.concat(chunks),
        headers: request.headers,
        url: request.url,
      });
      response.writeHead(uploadStatus).end("storage reply");
    });
    await new Promise<void>((resolve) => {
      storage.listen(0, "127.0.0.1", resolve);
    });
    stops.push(() => new Promise((resolve) => storage.close(() => resolve())));
    const mediaHost = await startMediaHost({
      "/photo.jpg": { body: PHOTO, contentType: "image/jpeg" },
    });
    stops.push(mediaHost.stop);
    const worker = await start();

    const path = "images/og_meta/photo.webp";
    const signedPath = `/storage/v1/object/upload/sign/images/${path}?token=t`;
    const payload = {
      bucket: "images",
      maxWidth: 300,
      path,
      signedUploadUrl: `http://127.0.0.1:${(storage.address() as AddressInfo).port}${signedPath}`,
      sourceUrl: `${mediaHost.origin}/photo.jpg`,
    };

    const response = await worker.post(
      "/convert-remote-image-to-webp",
      payload,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      bucket: "images",
      contentType: "image/webp",
      inputBytes: PHOTO.length,
      maxHeight: 1200,
      maxWidth: 300,
      outputBytes: uploads[0].body.length,
      path,
      quality: 82,
      requestId: "request-1",
      sourceUrl: payload.sourceUrl,
    });
    expect(uploads[0].url).toBe(signedPath);
    expect(uploads[0].headers).toMatchObject({
      "content-type": "image/webp",
      "x-upsert": "true",
    });
    expect(uploads[0].body.subarray(8, 12).toString()).toBe("WEBP");

    uploadStatus = 403;
    const refused = await worker.post("/convert-remote-image-to-webp", payload);
    expect(refused.status).toBe(502);
    expect((await refused.json()).error).toBe(
      "Signed storage upload failed with status 403: storage reply",
    );

    const invalid: Array<[object, string]> = [
      [{ sourceUrl: "photo.jpg" }, "sourceUrl must be a valid URL"],
      [
        { bucket: "avatars" },
        "Only the images bucket is supported for remote conversion",
      ],
      [
        { path: "images/global/../secret.webp" },
        "Only images/og_meta/ and images/global/ storage paths are supported",
      ],
      [
        { path: "images/global/other.webp" },
        "signedUploadUrl does not match the requested storage path",
      ],
    ];
    for (const [change, error] of invalid) {
      const rejected = await worker.post("/convert-remote-image-to-webp", {
        ...payload,
        ...change,
      });
      expect(rejected.status).toBe(400);
      expect((await rejected.json()).error).toBe(error);
    }

    const absent = await worker.post("/convert-remote-image-to-webp", {
      ...payload,
      sourceUrl: `${mediaHost.origin}/absent.jpg`,
    });
    expect(absent.status).toBe(422);
    expect((await absent.json()).error).toBe(
      "Failed to fetch remote image: 404",
    );
    expect(uploads).toHaveLength(2);
  });
});
