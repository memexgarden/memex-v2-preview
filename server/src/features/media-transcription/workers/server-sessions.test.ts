import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAudioFile,
  groqReply,
  joinSpeech,
  readRecordedSpeech,
  SERVICE_TOKEN,
  SHORT_FIXTURE_ID,
  startMediaHost,
  startWorker,
  stubProviders,
  stubWorkerEnvironment,
} from "./test-media-transcription-server";

const AUDIO_SECONDS = 160;
const AUDIO = buildAudioFile(AUDIO_SECONDS);
const SPEECH = readRecordedSpeech(75);
const SPEECH_TEXT = joinSpeech(SPEECH);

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
