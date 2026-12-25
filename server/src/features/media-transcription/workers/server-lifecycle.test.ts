import { once } from "node:events";
import http from "node:http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAudioFile,
  groqReply,
  joinSpeech,
  readRecordedSpeech,
  SERVICE_TOKEN,
  stallFfmpeg,
  startMediaHost,
  startStallingHost,
  startWorker,
  stubProviders,
  stubWorkerEnvironment,
  useOwnTempFolder,
} from "./test-media-transcription-server";

const AUDIO = buildAudioFile(20);
const MP3 = buildAudioFile(20, "mp3");
const SPEECH = readRecordedSpeech(15);

const stops: Array<() => Promise<void>> = [];

async function start() {
  const temp = useOwnTempFolder();
  const worker = await startWorker();
  const mediaHost = await startMediaHost({
    "/audio.m4a": { body: AUDIO, contentType: "audio/mp4" },
  });
  const stallingHost = await startStallingHost("first byte");
  stops.push(worker.stop, mediaHost.stop, stallingHost.stop, temp.stop);
  return { stallingHost, temp, url: `${mediaHost.origin}/audio.m4a`, worker };
}

async function startSession(
  worker: Awaited<ReturnType<typeof startWorker>>,
  payload: object,
) {
  const response = await worker.post("/start-session", payload);
  expect(response.status).toBe(200);
  return (await response.json()).sessionId as string;
}

beforeEach(stubWorkerEnvironment);

afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("a caller that leaves", () => {
  type Context = Awaited<ReturnType<typeof start>>;

  it.each<[string, (context: Context, signal: AbortSignal) => unknown]>([
    [
      "Groq transcription of a URL",
      ({ url, worker }, signal) =>
        worker.post("/transcribe", { url }, {}, signal),
    ],
    [
      "Groq transcription of an upload",
      ({ worker }, signal) =>
        worker.post(
          "/transcribe",
          { mediaBase64: MP3.toString("base64"), mimeType: "audio/mpeg" },
          {},
          signal,
        ),
    ],
    [
      "ElevenLabs transcription of a URL",
      ({ url, worker }, signal) =>
        worker.post("/transcribe", { url, provider: "elevenlabs" }, {}, signal),
    ],
    [
      "xAI transcription of a URL",
      ({ url, worker }, signal) =>
        worker.post("/transcribe", { url, provider: "xai" }, {}, signal),
    ],
    [
      "download of a recording",
      ({ stallingHost, worker }, signal) =>
        worker.post(
          "/transcribe",
          {
            url: `${stallingHost.origin}/recording.m4a`,
            provider: "xai",
            speakerId: true,
          },
          {},
          signal,
        ),
    ],
    [
      "conversion of a remote image",
      ({ stallingHost, worker }, signal) =>
        worker.post(
          "/convert-remote-image-to-webp",
          {
            bucket: "images",
            path: "images/og_meta/photo.webp",
            signedUploadUrl: `${stallingHost.origin}/object/upload/sign/images/images/og_meta/photo.webp?token=t`,
            sourceUrl: `${stallingHost.origin}/photo.jpg`,
          },
          {},
          signal,
        ),
    ],
  ])("ends the %s", async (_name, post) => {
    const context = await start();
    const { stallingHost, temp, worker } = context;
    stubProviders(stallingHost.reply);
    const caller = new AbortController();

    const answer = Promise.resolve(post(context, caller.signal));
    await vi.waitFor(() => expect(stallingHost.openCount()).toBe(1), 20_000);
    caller.abort();

    await expect(answer).rejects.toThrow("aborted");
    await vi.waitFor(() => expect(stallingHost.openCount()).toBe(0));
    await vi.waitFor(() => expect(temp.list()).toEqual([]));
    // The work does not start again, and its end is not a failure.
    expect(stallingHost.requests).toHaveLength(1);
    expect(worker.failures).toEqual([]);
  });

  it("ends the conversion of an uploaded image", async () => {
    const ffmpeg = stallFfmpeg("libwebp");
    const { worker } = await start();
    stops.push(ffmpeg.stop);
    const caller = new AbortController();

    const answer = worker.post(
      "/convert-image-to-webp",
      new Uint8Array([1, 2, 3]),
      {},
      caller.signal,
    );
    await vi.waitFor(() => expect(ffmpeg.runningCount()).toBe(1), 20_000);
    caller.abort();

    await expect(answer).rejects.toThrow("aborted");
    await vi.waitFor(() => expect(ffmpeg.runningCount()).toBe(0));
    expect(worker.failures).toEqual([]);
  });

  it("ends a session with its transcription", async () => {
    const { stallingHost, temp, url, worker } = await start();
    stubProviders(stallingHost.reply);
    const sessionId = await startSession(worker, { url });
    const caller = new AbortController();

    const answer = worker.post(
      "/transcribe-session",
      { sessionId },
      { "x-groq-api-key": "session-key" },
      caller.signal,
    );
    await vi.waitFor(() => expect(stallingHost.openCount()).toBe(1), 20_000);
    caller.abort();

    await expect(answer).rejects.toThrow("aborted");
    await vi.waitFor(() => expect(stallingHost.openCount()).toBe(0));
    await vi.waitFor(() => expect(temp.list()).toEqual([]));
    const gone = await worker.post("/next-chunk", { sessionId });
    expect(gone.status).toBe(404);
  });
});

describe("a session that closes", () => {
  it("ends its transcription", async () => {
    const { stallingHost, temp, url, worker } = await start();
    stubProviders(stallingHost.reply);
    const sessionId = await startSession(worker, { url });
    const answer = worker.post(
      "/transcribe-session",
      { sessionId },
      { "x-groq-api-key": "session-key" },
    );
    await vi.waitFor(() => expect(stallingHost.openCount()).toBe(1), 20_000);

    await worker.post("/close-session", { sessionId });

    expect((await answer).status).toBe(500);
    expect(String(worker.failures[0].error)).toContain(
      "Audio session is closed",
    );
    await vi.waitFor(() => expect(stallingHost.openCount()).toBe(0));
    expect(temp.list()).toEqual([]);
  });
});

describe("a stop of the server", () => {
  it("lets a transcription finish and refuses a new one", async () => {
    const { temp, url, worker } = await start();
    let answerGroq = () => {};
    const calls = stubProviders(
      () =>
        new Promise((resolve) => {
          answerGroq = () => resolve(groqReply(SPEECH));
        }),
    );
    const answer = worker.post("/transcribe", { url });
    await vi.waitFor(() => expect(calls).toHaveLength(1), 20_000);

    const stopped = worker.stopWork();
    const refused = await worker.post("/transcribe", { url });
    expect(refused.status).toBe(503);
    expect(await refused.json()).toEqual({
      error: "Media transcription is stopping",
      requestId: "request-1",
    });

    answerGroq();
    const response = await answer;
    expect(response.status).toBe(200);
    expect((await response.json()).text).toBe(joinSpeech(SPEECH));
    await stopped;
    expect(calls).toHaveLength(1);
    expect(temp.list()).toEqual([]);
  });

  it("creates no session from a request that arrives too late", async () => {
    const { stallingHost, temp, worker } = await start();
    const payload = JSON.stringify({ url: `${stallingHost.origin}/late.mp4` });
    const request = http.request(`${worker.origin}/start-session`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${SERVICE_TOKEN}`,
        "content-length": payload.length,
        expect: "100-continue",
      },
    });
    const answered = once(request, "response");
    request.flushHeaders();
    await once(request, "continue");
    request.write(payload.slice(0, 5));

    await worker.stopWork({ drainMs: 50 });
    request.end(payload.slice(5));
    const [response] = await answered;
    response.resume();

    expect(response.statusCode).toBe(503);
    // Time enough for a session that should not start.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(stallingHost.requests).toEqual([]);
    expect(temp.list()).toEqual([]);
  });

  it("cuts what does not finish: requests, processes and files", async () => {
    const ffmpeg = stallFfmpeg("silencedetect");
    const { stallingHost, temp, url, worker } = await start();
    stops.push(ffmpeg.stop);
    stubProviders(stallingHost.reply);
    await startSession(worker, { url });
    await vi.waitFor(() => expect(ffmpeg.runningCount()).toBe(1), 20_000);
    const answer = worker.post("/transcribe", { url, provider: "elevenlabs" });
    await vi.waitFor(() => expect(stallingHost.openCount()).toBe(1), 20_000);
    expect(temp.list()).not.toEqual([]);

    await worker.stopWork({ drainMs: 10 });

    expect(ffmpeg.runningCount()).toBe(0);
    expect(temp.list()).toEqual([]);
    expect((await answer).status).toBe(503);
    await vi.waitFor(() => expect(stallingHost.openCount()).toBe(0));
    expect(worker.failures).toEqual([]);
  });

  it("ends a progress write that Memex does not answer", async () => {
    const { stallingHost, url, worker } = await start();
    stubProviders(() => groqReply(SPEECH));
    vi.stubEnv("MEMEX_API_URL", stallingHost.origin);
    vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-role-key");

    const response = await worker.post("/transcribe", {
      url,
      progress: { mediaKey: "video", processingRequestId: "processing-1" },
    });
    expect(response.status).toBe(200);
    expect(stallingHost.openCount()).toBe(1);

    await worker.stopWork();
    await vi.waitFor(() => expect(stallingHost.openCount()).toBe(0));
    // Later writes of the stopped attempt do not start.
    expect(stallingHost.requests).toHaveLength(1);
  });
});
