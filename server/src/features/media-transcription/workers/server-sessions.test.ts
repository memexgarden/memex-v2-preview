import fs from "node:fs";
import http from "node:http";
import { setTimeout } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAudioFile,
  groqReply,
  joinSpeech,
  readRecordedSpeech,
  SERVICE_TOKEN,
  SHORT_FIXTURE_ID,
  stallFfmpeg,
  startMediaHost,
  startStallingHost,
  startWorker,
  stubProviders,
  stubWorkerEnvironment,
} from "./test-media-transcription-server";

const AUDIO_SECONDS = 160;
const AUDIO = buildAudioFile(AUDIO_SECONDS);
const SPEECH = readRecordedSpeech(75);
const SPEECH_TEXT = joinSpeech(SPEECH);

const GROQ_REFUSAL = {
  error: "Groq refused the transcription with status 400",
  requestId: "request-1",
};

const stops: Array<() => Promise<void>> = [];

async function start() {
  const worker = await startWorker();
  const mediaHost = await startMediaHost({
    "/audio.m4a": { body: AUDIO, contentType: "audio/mp4" },
  });
  stops.push(worker.stop, mediaHost.stop);
  return { mediaHost, url: `${mediaHost.origin}/audio.m4a`, worker };
}

beforeEach(stubWorkerEnvironment);

afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("transcription sessions", () => {
  async function startSession(
    worker: Awaited<ReturnType<typeof startWorker>>,
    payload: object,
  ) {
    const response = await worker.post("/start-session", payload);
    expect(response.status).toBe(200);
    const { contentType, sessionId } = await response.json();
    expect(contentType).toMatch(/^audio\//);
    return sessionId as string;
  }

  it("serves the chunks of a source until it ends", async () => {
    const { url, worker } = await start();
    const sessionId = await startSession(worker, { url, sourceType: "audio" });

    const chunk = await worker.post("/next-chunk", { sessionId });
    expect(chunk.status).toBe(200);
    expect(chunk.headers.get("x-chunk-index")).toBe("0");
    expect(chunk.headers.get("x-chunk-start-ms")).toBe("0");
    expect(chunk.headers.get("x-chunk-is-final")).toBe("true");
    expect(
      Math.round(Number(chunk.headers.get("x-media-duration-ms")) / 1000),
    ).toBe(AUDIO_SECONDS);
    const audio = Buffer.from(await chunk.arrayBuffer());
    expect(audio.subarray(4, 8).toString()).toBe("ftyp");
    expect(chunk.headers.get("x-audio-bytes")).toBe(String(audio.length));

    expect((await worker.post("/next-chunk", { sessionId })).status).toBe(204);

    const closed = await worker.post("/close-session", { sessionId });
    expect(await closed.json()).toEqual({
      ok: true,
      sessionId,
      requestId: "request-1",
    });
    const gone = await worker.post("/next-chunk", { sessionId });
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ error: "Unknown session" });
  });

  it("gives a chunk again when its first caller left", async () => {
    const ffmpeg = stallFfmpeg("fragmented.m4a", { onlyFirst: true });
    const { url, worker } = await start();
    stops.push(ffmpeg.stop);
    const sessionId = await startSession(worker, { url });
    const caller = new AbortController();
    const left = worker.post("/next-chunk", { sessionId }, {}, caller.signal);
    await vi.waitFor(() => expect(ffmpeg.runningCount()).toBe(1), 20_000);
    caller.abort();
    await expect(left).rejects.toThrow("aborted");
    await vi.waitFor(() => expect(ffmpeg.runningCount()).toBe(0));

    // The first request holds the session until its files are removed.
    const chunk = await vi.waitFor(async () => {
      const response = await worker.post("/next-chunk", { sessionId });
      expect(response.status).toBe(200);
      return response;
    }, 20_000);
    expect(chunk.headers.get("x-chunk-index")).toBe("0");
    expect((await chunk.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    expect((await worker.post("/next-chunk", { sessionId })).status).toBe(204);
    await worker.post("/close-session", { sessionId });
  });

  it("transcribes a source that ends just after a chunk border", async () => {
    const calls = stubProviders(() => groqReply(SPEECH));
    const { url, worker } = await start();
    const sessionId = await startSession(worker, {
      url,
      chunkStrategy: { maxChunkDurationMs: (AUDIO_SECONDS / 2) * 1000 },
    });

    const response = await worker.post(
      "/transcribe-session",
      { sessionId },
      { "x-groq-api-key": "session-key" },
    );
    expect(worker.failures).toEqual([]);
    expect(response.status).toBe(200);
    expect((await response.json()).text).toBe(`${SPEECH_TEXT} ${SPEECH_TEXT}`);
    expect(calls).toHaveLength(2);
    await worker.post("/close-session", { sessionId });
  });

  it("ends the other uploads when one chunk fails", async () => {
    const stallingHost = await startStallingHost("first byte");
    stops.push(stallingHost.stop);
    const calls = stubProviders((call, index) =>
      index === 0
        ? stallingHost.reply(call)
        : new Response("bad request", { status: 400 }),
    );
    const { url, worker } = await start();
    const sessionId = await startSession(worker, {
      url,
      chunkStrategy: { maxChunkDurationMs: 100_000 },
    });

    const response = await worker.post(
      "/transcribe-session",
      { sessionId },
      { "x-groq-api-key": "session-key" },
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual(GROQ_REFUSAL);
    expect(calls).toHaveLength(2);
    await vi.waitFor(() => expect(stallingHost.openCount()).toBe(0));
    await worker.post("/close-session", { sessionId });
  });

  it.each(["m4a", "mp3"] as const)(
    "transcribes an uploaded %s source with its waveform",
    async (format) => {
      const calls = stubProviders(() => groqReply(SPEECH));
      const { worker } = await start();
      const sessionId = await startSession(worker, {
        streamSource: true,
        forceTranscode: format !== "m4a",
      });

      const upload = await fetch(`${worker.origin}/upload-session-source`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${SERVICE_TOKEN}`,
          "x-session-id": sessionId,
          "x-source-format-hint": format,
        },
        body: new Uint8Array(
          format === "mp3" ? buildAudioFile(20, "mp3") : AUDIO,
        ),
      });
      expect(await upload.json()).toEqual({ ok: true, sessionId });

      const missingKey = await worker.post("/transcribe-session", {
        sessionId,
      });
      expect(missingKey.status).toBe(500);

      const response = await worker.post(
        "/transcribe-session",
        { sessionId, includeWaveform: true },
        { "x-groq-api-key": "session-key" },
      );
      expect(worker.failures).toEqual([]);
      expect(response.status).toBe(200);
      const transcription = await response.json();
      expect(transcription.text).toBe(SPEECH_TEXT);
      if (format === "m4a") {
        const { sampleRate, samples } = transcription.waveform;
        expect(sampleRate).toBe(1000);
        expect(samples).toHaveLength(256);
        // The fixture repeats a short tone with silence after it.
        const loud = samples.filter((sample: number) => sample > 0.01);
        expect(loud.length).toBeGreaterThan(50);
        expect(loud.length).toBeLessThan(120);
      }
      expect(calls[0].headers.get("authorization")).toBe("Bearer session-key");
    },
  );

  it("ends at a failed chunk while the source still sends", async () => {
    const calls = stubProviders(
      () => new Response("bad request", { status: 400 }),
    );
    const { worker } = await start();
    const sessionId = await startSession(worker, {
      streamSource: true,
      forceTranscode: true,
      chunkStrategy: { maxChunkDurationMs: 100_000 },
    });
    const upload = http.request(`${worker.origin}/upload-session-source`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${SERVICE_TOKEN}`,
        "x-session-id": sessionId,
        "x-source-format-hint": "mp3",
      },
    });
    upload.on("error", () => undefined);
    // MP3 frames can follow each other, so one file repeats as a long source.
    const audio = buildAudioFile(2, "mp3");
    upload.write(Buffer.concat(Array(80).fill(audio)));
    // ffmpeg reports its progress only while it gets data.
    const sending = setInterval(() => upload.write(audio), 100);
    stops.push(async () => {
      clearInterval(sending);
      upload.destroy();
    });

    const response = await worker.post(
      "/transcribe-session",
      { sessionId },
      { "x-groq-api-key": "session-key" },
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual(GROQ_REFUSAL);
    expect(calls).toHaveLength(1);
    expect(upload.writableEnded).toBe(false);
    await worker.post("/close-session", { sessionId });
  });

  // Vitest fails the run on an uncaught error, which would end the worker.
  it("keeps running when a session closes during a write of its source", async () => {
    const { worker } = await start();
    const sessionId = await startSession(worker, {
      streamSource: true,
      forceTranscode: true,
    });
    const written = Promise.withResolvers<() => void>();
    for (const method of ["write", "writev"] as const) {
      const writeToDisk = fs[method];
      vi.spyOn(fs, method).mockImplementation(((...args: unknown[]) => {
        const onWritten = args.pop() as (...result: unknown[]) => void;
        Reflect.apply(writeToDisk, fs, [
          ...args,
          (...result: unknown[]) => written.resolve(() => onWritten(...result)),
        ]);
      }) as never);
    }
    const upload = http.request(`${worker.origin}/upload-session-source`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${SERVICE_TOKEN}`,
        "x-session-id": sessionId,
        "x-source-format-hint": "mp3",
      },
    });
    upload.on("error", () => undefined);
    stops.push(async () => void upload.destroy());
    upload.write(buildAudioFile(2, "mp3"));

    const endWrite = await written.promise;
    const closed = await worker.post("/close-session", { sessionId });
    expect(closed.status).toBe(200);
    endWrite();
    await setTimeout(100);

    const gone = await worker.post("/next-chunk", { sessionId });
    expect(gone.status).toBe(404);
  });

  it("transcribes an HLS session with its waveform", async () => {
    stubProviders(() => groqReply(SPEECH));
    const { mediaHost, worker } = await start();
    const sessionId = await startSession(worker, {
      url: `${mediaHost.origin}/${SHORT_FIXTURE_ID}/master.m3u8`,
    });
    const response = await worker.post(
      "/transcribe-session",
      { sessionId, includeWaveform: true },
      { "x-groq-api-key": "session-key" },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-session-id")).toBe(sessionId);
    const transcription = await response.json();
    expect(transcription.text).toBe(SPEECH_TEXT);
    expect(transcription.waveform).toBeTruthy();
  });

  it("says that an HLS session gives no single chunks", async () => {
    stubProviders(() => groqReply(SPEECH));
    const { mediaHost, worker } = await start();
    const sessionId = await startSession(worker, {
      url: `${mediaHost.origin}/${SHORT_FIXTURE_ID}/master.m3u8`,
    });

    const chunk = await worker.post(
      "/next-chunk",
      { sessionId },
      {},
      AbortSignal.timeout(5_000),
    );
    expect(chunk.status).toBe(409);
    expect(await chunk.json()).toEqual({
      error: "An HLS session gives no single chunks. Use /transcribe-session",
      requestId: "request-1",
    });

    const response = await worker.post(
      "/transcribe-session",
      { sessionId },
      { "x-groq-api-key": "session-key" },
    );
    expect((await response.json()).text).toBe(SPEECH_TEXT);
  });

  it("rejects a session without a source and an unknown session", async () => {
    const { worker } = await start();
    const missing = await worker.post("/start-session");
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ error: "Missing url" });

    for (const path of [
      "/next-chunk",
      "/upload-session-source",
      "/transcribe-session",
    ]) {
      const unknown = await worker.post(path, { sessionId: "unknown" });
      expect(unknown.status).toBe(404);
      expect(await unknown.json()).toEqual({ error: "Unknown session" });
    }
  });
});
