import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { MediaTranscriptionService } from "../services/media-transcription-service";
import {
  buildAudioFile,
  diarizedReply,
  formOf,
  groqReply,
  joinSpeech,
  MEDIUM_FIXTURE_ID,
  type ProviderCall,
  type RecordedSegment,
  readRecordedChunks,
  readRecordedSpeech,
  SERVICE_TOKEN,
  SHORT_FIXTURE_ID,
  SOURCE_MASTER_PLAYLIST,
  startMediaHost,
  startWorker,
  stubProviders,
  stubWorkerEnvironment,
} from "./test-media-transcription-server";

const AUDIO_SECONDS = 160;
const AUDIO = buildAudioFile(AUDIO_SECONDS);
// Short enough for one Groq section.
const SHORT_AUDIO = buildAudioFile(80);
const SPEECH = readRecordedSpeech(75);
const SPEECH_TEXT = joinSpeech(SPEECH);

const stops: Array<() => Promise<void>> = [];

async function start() {
  const worker = await startWorker();
  const mediaHost = await startMediaHost({
    "/audio.m4a": { body: AUDIO, contentType: "audio/mp4" },
    "/short-audio.m4a": { body: SHORT_AUDIO, contentType: "audio/mp4" },
  });
  stops.push(worker.stop, mediaHost.stop);
  return { mediaHost, url: `${mediaHost.origin}/audio.m4a`, worker };
}

// The real master playlist names its renditions by absolute paths.
const AUDIO_PLAYLIST_PATH =
  "/amplify_video/2037746665428516864/pl/mp4a/64000/l9RUFs8K53cCO96C.m3u8";

/** A host with an HLS video of about nine minutes. */
async function startVideoHost() {
  const fixtureAudio = await readFile(
    new URL(`./test-fixtures/${SHORT_FIXTURE_ID}/audio.m3u8`, import.meta.url),
    "utf8",
  );
  const videoHost = await startMediaHost({
    "/video.m3u8": {
      body: SOURCE_MASTER_PLAYLIST,
      contentType: "application/x-mpegURL",
    },
    [AUDIO_PLAYLIST_PATH]: {
      body: fixtureAudio.replaceAll("../primitives/", "/primitives/"),
      contentType: "application/x-mpegURL",
    },
  });
  stops.push(videoHost.stop);
  return videoHost;
}

// Recorded from Groq, which answered 403 to a request with an unknown key.
const GROQ_REFUSAL =
  '{"error":{"message":"Access denied. Please check your network settings."}}';

const uploadedFile = (call: ProviderCall) => formOf(call).get("file") as File;

beforeEach(stubWorkerEnvironment);

afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("fixture replay", () => {
  // The replay runs the real playlist, chunk and merge code with recorded
  // provider responses.
  it.each([SHORT_FIXTURE_ID, MEDIUM_FIXTURE_ID])(
    "replays the recorded chunks of %s",
    async (fixtureId) => {
      vi.stubEnv("MEDIA_TRANSCRIPTION_ENABLE_TEST_MODE", "true");
      const { worker } = await start();
      const recordedChunks = readRecordedChunks(fixtureId);

      const response = await worker.post("/transcribe", {
        testMode: { enabled: true, fixtureId },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("x-transcription-test-fixture-id")).toBe(
        fixtureId,
      );
      const transcription = await response.json();

      const spoken = (text: string) => text.replace(/\s+/g, " ").trim();
      expect(spoken(transcription.text)).toBe(
        spoken(recordedChunks.map((chunk) => chunk.response.text).join(" ")),
      );
      const recordedSegments = recordedChunks.flatMap((chunk) =>
        chunk.response.segments.map((segment) => ({
          start: segment.start + chunk.startMs / 1000,
          text: spoken(segment.text),
        })),
      );
      expect(transcription.segments).toHaveLength(recordedSegments.length);
      const last = transcription.segments.at(-1);
      expect(spoken(last.text)).toBe(recordedSegments.at(-1)?.text);
      expect(last.start).toBeCloseTo(recordedSegments.at(-1)!.start, 3);
    },
  );

  it("finds a fixture by its source URL and reports an unknown one", async () => {
    vi.stubEnv("MEDIA_TRANSCRIPTION_ENABLE_TEST_MODE", "true");
    const { worker } = await start();
    const replay = (url: string) =>
      worker.post("/transcribe", {
        url,
        testMode: { enabled: true, validateAudioProbe: false },
      });

    const found = await replay(
      "https://video.twimg.com/amplify_video/2037746665428516864/pl/y3zefRH5nvF4ue5J.m3u8?tag=21",
    );
    expect(found.headers.get("x-transcription-test-fixture-id")).toBe(
      SHORT_FIXTURE_ID,
    );

    const unknown = await replay("https://video.twimg.com/other.m3u8");
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({
      error: "No matching transcription fixture found",
      requestId: "request-1",
    });
  });
});

describe("Groq transcription", () => {
  it("transcribes the audio rendition of an HLS video", async () => {
    const calls = stubProviders(() => groqReply(SPEECH));
    const { worker } = await start();
    const videoHost = await startVideoHost();

    const response = await worker.post("/transcribe", {
      url: `${videoHost.origin}/video.m3u8`,
    });
    expect(worker.failures).toEqual([]);
    expect(response.status).toBe(200);
    expect((await response.json()).text).toBe(SPEECH_TEXT);

    expect(new Set(videoHost.requests)).toEqual(
      new Set([
        "/video.m3u8",
        AUDIO_PLAYLIST_PATH,
        "/primitives/init.mp4",
        "/primitives/sound.m4s",
      ]),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      "https://api.groq.com/openai/v1/audio/transcriptions",
    );
    expect(calls[0].headers.get("authorization")).toBe("Bearer groq-key");
    expect(formOf(calls[0]).get("model")).toBe("whisper-large-v3-turbo");
    expect(formOf(calls[0]).getAll("timestamp_granularities[]")).toEqual([
      "segment",
      "word",
    ]);
  });

  it("transcribes an audio file by its URL", async () => {
    const calls = stubProviders(() => groqReply(SPEECH));
    const { mediaHost, worker } = await start();
    const url = `${mediaHost.origin}/short-audio.m4a`;

    const response = await worker.post("/transcribe", { url });
    expect(response.status).toBe(200);
    const transcription = await response.json();
    expect(transcription.text).toBe(SPEECH_TEXT);
    expect(transcription.segments).toHaveLength(SPEECH.length);
    expect(calls).toHaveLength(1);
    expect(uploadedFile(calls[0]).type).toBe("audio/mp4");
  });

  it("passes a refusal of Groq on without its answer", async () => {
    const calls = stubProviders(
      () => new Response(GROQ_REFUSAL, { status: 403 }),
    );
    const { mediaHost, worker } = await start();
    const refusal = {
      error: "Groq refused the transcription with status 403",
      requestId: "request-1",
    };

    const fromUrl = await worker.post("/transcribe", {
      url: `${mediaHost.origin}/short-audio.m4a`,
    });
    expect(fromUrl.status).toBe(403);
    expect(await fromUrl.json()).toEqual(refusal);
    expect(calls[0].headers.get("authorization")).toBe("Bearer groq-key");

    const fromUpload = await worker.post("/transcribe", {
      mediaBase64: buildAudioFile(20, "wav").toString("base64"),
      mimeType: "audio/wav",
    });
    expect(fromUpload.status).toBe(403);
    expect(await fromUpload.json()).toEqual(refusal);
    expect(worker.failures).toEqual([]);
  });

  it("retries an overloaded provider", async () => {
    const calls = stubProviders((_call, index) =>
      index === 0
        ? new Response("Over capacity", { status: 503 })
        : groqReply(SPEECH),
    );
    const { mediaHost, worker } = await start();
    const response = await worker.post("/transcribe", {
      url: `${mediaHost.origin}/short-audio.m4a`,
    });
    expect((await response.json()).text).toBe(SPEECH_TEXT);
    expect(calls).toHaveLength(2);
  });

  it("does not make Memex send the media again when Groq stays overloaded", async () => {
    stubProviders(() => new Response("Over capacity", { status: 503 }));
    const { mediaHost, worker } = await start();
    const mediaTranscription = new MediaTranscriptionService({
      authToken: SERVICE_TOKEN,
      logger: new MemoryLoggerService(),
      serviceUrl: `${worker.origin}/transcribe`,
    });

    await expect(
      runBoundaryEffect(
        mediaTranscription.transcribeMediaUrl(
          `${mediaHost.origin}/short-audio.m4a`,
        ),
      ),
    ).rejects.toThrow("Media transcription request failed");
    expect(worker.failures).toHaveLength(1);
  });

  it("transcribes uploaded audio", async () => {
    const calls = stubProviders(() => groqReply(SPEECH));
    const { worker } = await start();

    const response = await worker.post("/transcribe", {
      mediaBase64: buildAudioFile(20, "wav").toString("base64"),
      mimeType: "audio/wav",
      fileName: "audio.wav",
    });
    expect(worker.failures).toEqual([]);
    expect(response.status).toBe(200);
    expect((await response.json()).text).toBe(SPEECH_TEXT);
    expect(calls).toHaveLength(1);
    expect(uploadedFile(calls[0]).type).toBe("audio/flac");
  });

  // ffmpeg writes the index of an m4a file at its end.
  it("transcribes an uploaded m4a file with its index at the end", async () => {
    const calls = stubProviders(() => groqReply(SPEECH));
    const { worker } = await start();
    expect(SHORT_AUDIO.indexOf("moov")).toBeGreaterThan(
      SHORT_AUDIO.indexOf("mdat"),
    );

    const response = await worker.post("/transcribe", {
      mediaBase64: SHORT_AUDIO.toString("base64"),
      mimeType: "audio/mp4",
      fileName: "audio.m4a",
    });
    expect(worker.failures).toEqual([]);
    expect(response.status).toBe(200);
    expect((await response.json()).text).toBe(SPEECH_TEXT);
    expect(calls).toHaveLength(1);
  });

  it("sends its progress to Memex", async () => {
    vi.stubEnv("MEMEX_API_URL", "https://memex.example/");
    vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "service-role");
    const progressCalls: Array<{ name: string; params: object }> = [];
    stubProviders((call) => {
      if (!call.url.startsWith("https://memex.example/")) {
        return groqReply(SPEECH);
      }
      expect(call.headers.get("x-memex-key")).toBe("service-role");
      progressCalls.push({
        name: call.url.replace("https://memex.example/api/v1/rest/rpc/", ""),
        params: JSON.parse(String(call.body)),
      });
      return new Response(null, { status: 204 });
    });
    const { mediaHost, worker } = await start();
    const url = `${mediaHost.origin}/short-audio.m4a`;

    await worker.post("/transcribe", {
      url,
      progress: { processingRequestId: "processing-1", mediaKey: "video-1" },
    });
    const request = { p_request_id: "processing-1", p_media_key: "video-1" };
    await vi.waitFor(() => expect(progressCalls).toHaveLength(3));
    expect(progressCalls).toEqual([
      { name: "start_content_processing_transcription", params: request },
      {
        name: "update_content_processing_transcription_progress",
        params: expect.objectContaining({
          ...request,
          p_stage: "transcribing",
          p_total_chunks: 1,
        }),
      },
      {
        name: "record_content_processing_transcript_chunk",
        params: expect.objectContaining({
          ...request,
          p_chunk_index: 0,
          p_start_ms: 0,
        }),
      },
    ]);
  });
});

describe("transcription with speakers", () => {
  // Two speakers take turns in each chunk, and the provider numbers them in
  // another order in each one. A sample with one voice joins the speakers.
  const twoSpeakers = (segmentIndex: number) => segmentIndex % 2;
  const reply = (call: ProviderCall, index: number) =>
    index < 2
      ? diarizedReply(SPEECH, (segmentIndex) =>
          twoSpeakers(segmentIndex + index),
        )
      : diarizedReply(SPEECH);
  const textOfTurns = (remainder: number) =>
    joinSpeech(
      SPEECH.filter((_segment, index) => twoSpeakers(index) === remainder),
    );
  const textOfSpeaker = (
    segments: Array<RecordedSegment & { speakerId?: string }>,
    speakerId: string,
  ) =>
    joinSpeech(segments.filter((segment) => segment.speakerId === speakerId));

  it.each([
    ["xai", "https://api.x.ai/v1/stt"],
    ["elevenlabs", "https://api.elevenlabs.io/v1/speech-to-text"],
  ])("joins the speakers of the chunks with %s", async (provider, endpoint) => {
    const calls = stubProviders(reply);
    const { url, worker } = await start();

    const response = await worker.post("/transcribe", {
      url,
      provider,
      speakerId: true,
      chunkDurationSeconds: 80,
      sampleSeconds: 5,
    });
    expect(worker.failures).toEqual([]);
    expect(response.status).toBe(200);
    const transcription = await response.json();

    expect(transcription.text).toBe(`${SPEECH_TEXT} ${SPEECH_TEXT}`);
    expect(textOfSpeaker(transcription.segments, "1")).toBe(
      `${textOfTurns(0)} ${textOfTurns(0)}`,
    );
    expect(textOfSpeaker(transcription.segments, "2")).toBe(
      `${textOfTurns(1)} ${textOfTurns(1)}`,
    );
    // The second chunk starts after the first one.
    const last = transcription.segments.at(-1);
    expect(last.end).toBeGreaterThan(80 + SPEECH.at(-1)!.end - 1);
    expect(last.end).toBeLessThan(AUDIO_SECONDS);
    expect(transcription.reconciliation).toMatchObject({
      status: "candidate_matching_completed",
      tests: [
        { chunkIndex: 1, result: { sameSpeaker: true, threshold: 0.9 } },
        { chunkIndex: 1, result: { sameSpeaker: true, threshold: 0.9 } },
      ],
    });
    expect(calls.map((call) => call.url)).toEqual(calls.map(() => endpoint));
    expect(calls.length).toBeGreaterThan(2);
    expect(formOf(calls[0]).get("diarize")).toBe("true");
  });

  it.each(["xai", "elevenlabs"])(
    "finds the speakers of an HLS video with %s",
    async (provider) => {
      stubProviders(reply);
      const { worker } = await start();
      const videoHost = await startVideoHost();

      const response = await worker.post("/transcribe", {
        url: `${videoHost.origin}/video.m3u8`,
        provider,
        speakerId: true,
      });
      expect(worker.failures).toEqual([]);
      expect(response.status).toBe(200);
      const { segments } = await response.json();
      expect(textOfSpeaker(segments, "1")).toBe(textOfTurns(0));
      expect(textOfSpeaker(segments, "2")).toBe(textOfTurns(1));
    },
  );

  it("transcribes a file in chunks with xAI", async () => {
    const calls = stubProviders(reply);
    const { url, worker } = await start();
    const request = { url, chunkDurationSeconds: 80, sampleSeconds: 5 };

    const diagnostics = await (
      await worker.post("/__diag-xai-chunked-file-stt", request)
    ).json();
    expect(diagnostics.sourceMedia).toMatchObject({
      chunkCount: 2,
      failedChunkCount: 0,
      successfulChunkCount: 2,
    });
    expect(diagnostics.merged.text).toBe(`${SPEECH_TEXT} ${SPEECH_TEXT}`);
    expect(diagnostics.reconciliation.rankedChunks).toHaveLength(2);
    // Only the first speaker talks for the 30 seconds that a match needs, so
    // the other one stays a separate speaker in each chunk.
    expect(
      Object.values(diagnostics.reconciliation.localToGlobalSpeakerId).sort(),
    ).toEqual(["1", "1", "2", "3"]);

    calls.length = 0;
    const matched = await (
      await worker.post("/__diag-xai-chunked-file-stt", {
        ...request,
        minSpeakerSeconds: 5,
      })
    ).json();
    expect(
      Object.values(matched.reconciliation.localToGlobalSpeakerId).sort(),
    ).toEqual(["1", "1", "2", "2"]);

    calls.length = 0;
    const transcription = await (
      await worker.post("/transcribe", { ...request, provider: "xai" })
    ).json();
    expect(transcription.text).toBe(`${SPEECH_TEXT} ${SPEECH_TEXT}`);
    expect(transcription.transcription_info.language).toBe("en");
    expect(formOf(calls[0]).get("diarize")).toBe("false");
    expect(uploadedFile(calls[0]).type).toBe("audio/wav");
  });

  it("transcribes the audio rendition of an HLS video with xAI", async () => {
    const calls = stubProviders(() => diarizedReply(SPEECH));
    const { worker } = await start();
    const videoHost = await startVideoHost();

    const response = await worker.post("/transcribe", {
      url: `${videoHost.origin}/video.m3u8`,
      provider: "xai",
    });
    expect(worker.failures).toEqual([]);
    expect(response.status).toBe(200);
    expect((await response.json()).text).toBe(SPEECH_TEXT);
    expect(calls).toHaveLength(1);
    expect(uploadedFile(calls[0]).type).toBe("audio/wav");
  });

  it("reports that no chunk could be transcribed with xAI", async () => {
    stubProviders(() => new Response("bad request", { status: 400 }));
    const { url, worker } = await start();

    const response = await worker.post("/transcribe", { url, provider: "xai" });
    expect(response.status).toBe(502);
    expect((await response.json()).error).toBe(
      "xAI transcription produced no successful chunks",
    );
  });

  it("checks one file with xAI", async () => {
    stubProviders(() => diarizedReply(SPEECH, twoSpeakers));
    const { url, worker } = await start();

    const response = await worker.post("/__diag-xai-file-stt", {
      url,
      language: "en",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      request: { diarize: true, language: "en", sourceUrl: url },
      requestId: "request-1",
      xai: {
        ok: true,
        status: 200,
        summary: {
          hasText: true,
          speakers: ["0", "1"],
          duration: SPEECH.at(-1)!.end,
        },
      },
    });
  });

  it("lets ElevenLabs open a media URL and sends uploaded audio", async () => {
    const calls = stubProviders(() => diarizedReply(SPEECH, twoSpeakers));
    const { url, worker } = await start();

    const byUrl = await worker.post("/transcribe", {
      url,
      provider: "elevenlabs",
      language: "en",
    });
    expect((await byUrl.json()).text).toBe(SPEECH_TEXT);
    expect(formOf(calls[0]).get("source_url")).toBe(url);
    expect(formOf(calls[0]).get("language_code")).toBe("en");
    expect(calls[0].headers.get("xi-api-key")).toBe("elevenlabs-key");

    const uploaded = await worker.post("/transcribe", {
      mediaBase64: AUDIO.toString("base64"),
      mimeType: "audio/mp4",
      provider: "elevenlabs",
      elevenLabsApiKey: "own-key",
      speakerId: true,
    });
    const transcription = await uploaded.json();
    expect(transcription.text).toBe(SPEECH_TEXT);
    expect(textOfSpeaker(transcription.segments, "2")).toBe(
      joinSpeech(SPEECH.filter((_segment, index) => twoSpeakers(index) === 1)),
    );
    expect(transcription.transcription_info).toEqual({
      duration: SPEECH.at(-1)!.end,
      language: "en",
    });
    expect(uploadedFile(calls[1]).type).toBe("audio/wav");
    expect(calls[1].headers.get("xi-api-key")).toBe("own-key");
  });

  it("passes a refusal of ElevenLabs on", async () => {
    stubProviders(
      () =>
        new Response('{"detail":{"status":"invalid_api_key"}}', {
          status: 401,
          headers: { "request-id": "eleven-1" },
        }),
    );
    const { url, worker } = await start();
    const response = await worker.post("/transcribe", {
      url,
      provider: "elevenlabs",
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      detail: { status: "invalid_api_key" },
    });
    expect(response.headers.get("x-upstream-request-id")).toBe("eleven-1");
  });
});
