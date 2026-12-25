import { setTimeout as waitRealTime } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAudioFile,
  groqReply,
  joinSpeech,
  readRecordedSpeech,
  stallFfmpeg,
  startMediaHost,
  startStallingHost,
  startWorker,
  stubProviders,
  stubWorkerEnvironment,
  useOwnTempFolder,
} from "./test-media-transcription-server";

// The feature is off in production, and its requests need the same limits.
vi.mock("./worker-config.mjs", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ENABLE_DEEPINFRA_PRIMARY_TRANSCRIPTION: true,
}));

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const AUDIO = buildAudioFile(20);
const PHOTO_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const SPEECH = readRecordedSpeech(15);

const stops: Array<() => Promise<void>> = [];

async function start() {
  const worker = await startWorker();
  const mediaHost = await startMediaHost({
    "/audio.m4a": { body: AUDIO, contentType: "audio/mp4" },
    "/photo.png": { body: PHOTO_BYTES, contentType: "image/png" },
  });
  stops.push(worker.stop, mediaHost.stop);
  return { mediaHost, url: `${mediaHost.origin}/audio.m4a`, worker };
}

async function startStall(answer: "none" | "first byte") {
  const host = await startStallingHost(answer);
  stops.push(host.stop);
  return host;
}

/** Lets the clock of the worker run until the answer comes, up to `limitMs`. */
async function answerWithin(limitMs: number, answer: Promise<Response>) {
  let isAnswered = false;
  const settled = answer.finally(() => {
    isAnswered = true;
  });
  settled.catch(() => undefined);
  for (let passedMs = 0; passedMs <= limitMs; passedMs += 5 * SECOND) {
    await vi.advanceTimersByTimeAsync(5 * SECOND);
    // The network and the processes run in real time.
    await waitRealTime(5);
    if (isAnswered) return settled;
  }
  return Promise.race([
    settled,
    waitRealTime(10 * SECOND).then(() => {
      throw new Error(`No answer within ${limitMs} ms`);
    }),
  ]);
}

beforeEach(() => {
  stubWorkerEnvironment();
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout"],
    shouldAdvanceTime: true,
  });
});

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(stops.splice(0).map((stop) => stop()));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("limits of provider requests", () => {
  it("ends a Groq request whose answer stops in its body", async () => {
    const host = await startStall("first byte");
    stubProviders(host.reply);
    const { url, worker } = await start();

    const answer = worker.post(
      "/transcribe",
      { url },
      { "x-groq-max-attempts": "1" },
    );
    await vi.waitFor(() => expect(host.requests).toHaveLength(1), 20_000);

    expect((await answerWithin(3 * MINUTE, answer)).status).toBe(500);
    expect(String(worker.failures[0].error)).toContain("timed out");
    await vi.waitFor(() => expect(host.openCount()).toBe(0));
  });

  it("falls back to Groq when a DeepInfra answer stops in its body", async () => {
    vi.stubEnv("DEEPINFRA_API_KEY", "deepinfra-key");
    const host = await startStall("first byte");
    stubProviders((call) =>
      call.url.includes("deepinfra") ? host.reply(call) : groqReply(SPEECH),
    );
    const { url, worker } = await start();

    const answer = worker.post(
      "/transcribe",
      { url },
      { "x-groq-max-attempts": "1" },
    );
    await vi.waitFor(() => expect(host.requests).toHaveLength(1), 20_000);

    const response = await answerWithin(3 * MINUTE, answer);
    expect(response.status).toBe(200);
    expect((await response.json()).text).toBe(joinSpeech(SPEECH));
    await vi.waitFor(() => expect(host.openCount()).toBe(0));
  });

  it("ends an ElevenLabs request whose answer stops in its body", async () => {
    const host = await startStall("first byte");
    stubProviders(host.reply);
    const { url, worker } = await start();

    const answer = worker.post("/transcribe", { url, provider: "elevenlabs" });
    await vi.waitFor(() => expect(host.requests).toHaveLength(1), 20_000);

    expect((await answerWithin(16 * MINUTE, answer)).status).toBe(500);
    expect(String(worker.failures[0].error)).toContain("timed out");
    await vi.waitFor(() => expect(host.openCount()).toBe(0));
  });
});

describe("limits of downloads and uploads", () => {
  const path = "images/og_meta/photo.webp";
  const convert = (origins: { source: string; storage: string }) => ({
    bucket: "images",
    path,
    signedUploadUrl: `${origins.storage}/storage/v1/object/upload/sign/images/${path}?token=t`,
    sourceUrl: `${origins.source}/photo.png`,
  });

  it.each(["none", "first byte"] as const)(
    "ends the download of an image that sends: %s",
    async (answered) => {
      const host = await startStall(answered);
      const { worker } = await start();

      const answer = worker.post(
        "/convert-remote-image-to-webp",
        convert({ source: host.origin, storage: host.origin }),
      );
      await vi.waitFor(() => expect(host.requests).toHaveLength(1), 20_000);

      const response = await answerWithin(2 * MINUTE, answer);
      expect(response.status).toBe(422);
      expect((await response.json()).error).toContain("timed out");
      await vi.waitFor(() => expect(host.openCount()).toBe(0));
    },
  );

  it("ends the upload of an image to a storage that does not answer", async () => {
    const host = await startStall("none");
    const { mediaHost, worker } = await start();

    const answer = worker.post(
      "/convert-remote-image-to-webp",
      convert({ source: mediaHost.origin, storage: host.origin }),
    );
    await vi.waitFor(() => expect(host.requests).toHaveLength(1), 20_000);

    const response = await answerWithin(2 * MINUTE, answer);
    expect(response.status).toBe(422);
    expect((await response.json()).error).toContain("timed out");
    await vi.waitFor(() => expect(host.openCount()).toBe(0));
  });

  it("ends the download of a recording and removes its files", async () => {
    const temp = useOwnTempFolder();
    stops.push(temp.stop);
    const host = await startStall("first byte");
    const { worker } = await start();

    const answer = worker.post("/transcribe", {
      url: `${host.origin}/recording.m4a`,
      provider: "xai",
      speakerId: true,
    });
    await vi.waitFor(() => expect(host.requests).toHaveLength(1), 20_000);

    expect((await answerWithin(31 * MINUTE, answer)).status).toBe(500);
    expect(String(worker.failures[0].error)).toContain("timed out");
    await vi.waitFor(() => expect(host.openCount()).toBe(0));
    expect(temp.list()).toEqual([]);
  });
});

describe("limits of a session", () => {
  async function startSession(
    worker: Awaited<ReturnType<typeof startWorker>>,
    url: string,
  ) {
    const response = await worker.post("/start-session", { url });
    return (await response.json()).sessionId as string;
  }

  it("ends the wait for segments that ffmpeg does not write", async () => {
    // Progress without a segment, as from a process that hangs on its files.
    const ffmpeg = stallFfmpeg("silencedetect", {
      script: 'echo "out_time=02:00:00.000000" >&3',
    });
    stops.push(ffmpeg.stop);
    const { url, worker } = await start();
    const sessionId = await startSession(worker, url);
    await vi.waitFor(() => expect(ffmpeg.startCount()).toBe(1), 20_000);

    const answer = worker.post("/next-chunk", { sessionId });

    expect((await answerWithin(6 * MINUTE, answer)).status).toBe(500);
    expect(String(worker.failures[0].error)).toContain("timed out");

    await worker.post("/close-session", { sessionId });
    expect(ffmpeg.runningCount()).toBe(0);
  });

  it("keeps no timer when ffmpeg ends without the segments", async () => {
    const ffmpeg = stallFfmpeg("silencedetect", {
      script: 'printf "out_time=02:00:00.000000\\nprogress=end\\n" >&3; exit 0',
    });
    stops.push(ffmpeg.stop);
    const { url, worker } = await start();
    const sessionId = await startSession(worker, url);

    const answer = worker.post("/next-chunk", { sessionId });

    expect((await answerWithin(MINUTE, answer)).status).toBe(500);
    expect(String(worker.failures[0].error)).toContain(
      "finished before expected chunk segments were written",
    );
    // The end of the source still waits up to a second for its segment list.
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(0), 3_000);
    await worker.post("/close-session", { sessionId });
  });

  it("transcribes without the waveform that ffmpeg does not finish", async () => {
    const ffmpeg = stallFfmpeg("-ar 1000 ");
    stops.push(ffmpeg.stop);
    stubProviders(() => groqReply(SPEECH));
    const { url, worker } = await start();
    const sessionId = await startSession(worker, url);

    const answer = worker.post(
      "/transcribe-session",
      { sessionId, includeWaveform: true },
      { "x-groq-api-key": "session-key" },
    );
    await vi.waitFor(() => expect(ffmpeg.startCount()).toBe(1), 20_000);

    const response = await answerWithin(5 * MINUTE, answer);
    expect(response.status).toBe(200);
    const transcription = await response.json();
    expect(transcription.text).toBe(joinSpeech(SPEECH));
    expect(transcription.waveform).toBeUndefined();
    expect(ffmpeg.runningCount()).toBe(0);
    await worker.post("/close-session", { sessionId });
  });
});
