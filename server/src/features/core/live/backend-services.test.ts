import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BackendDatabaseClient } from "../database/database";
import { runBoundaryEffect } from "../utils/boundary-effect";
import { createBackendServices } from "./backend-services";

type SentRequest = {
  url: string;
  headers: Headers;
  body: unknown;
  signal?: AbortSignal | null;
};

let sent: SentRequest[] = [];
let respond: (request: SentRequest, signal: AbortSignal | undefined) => unknown;

function createServices(env: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(env)) {
    vi.stubEnv(key, value);
  }
  return createBackendServices({ db: {} as BackendDatabaseClient });
}

beforeEach(() => {
  sent = [];
  respond = () => new Response("{}", { status: 404 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = {
        url: input instanceof Request ? input.url : String(input),
        headers: new Headers(init?.headers),
        body: init?.body,
        signal: init?.signal,
      };
      sent.push(request);
      return respond(request, init?.signal ?? undefined);
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** The URLs that a call requests. The fake answers fail most of the calls. */
async function requestsOf(call: () => unknown): Promise<string[]> {
  sent = [];
  const result = call();
  await Promise.resolve(
    Effect.isEffect(result) ? Effect.runPromise(result as never) : result,
  ).catch(() => undefined);
  return sent.map((request) => request.url);
}

/** Answers only when the caller aborts, as a server that hangs does. */
const hang = (_request: SentRequest, signal: AbortSignal | undefined) =>
  new Promise((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason));
  });

const pdfInput = { userId: "user-1", sourceUrl: "https://media.test/a.pdf" };

describe("social content services", () => {
  const SOCIALCRAWL = {
    MEMEX_SOCIAL_PROVIDER_MODE: "socialcrawl",
    SOCIALCRAWL_API_KEY: "social-key",
    SOCIALCRAWL_BASE_URL: "https://social.test",
  };

  it("asks the configured provider for the content of each platform", async () => {
    const services = createServices(SOCIALCRAWL);
    const { youtubeTranscripts, youtubeChannels, twitter, facebook } = services;
    const { instagram, tiktok, reddit } = services;
    const calls = [
      () => youtubeTranscripts.fetchVideoInfo("video-1"),
      () => youtubeTranscripts.fetchTranscript("video-1", "de"),
      () => youtubeChannels.fetchChannelInfo("channel-1"),
      () => youtubeChannels.fetchChannelVideoPage!("channel-1", {}),
      () => youtubeChannels.fetchChannelVideos("channel-1"),
      () => twitter.fetchTweet("12"),
      () => twitter.fetchPublicXUserProfileByUsername("someone"),
      () => facebook.fetchPost("https://www.facebook.com/a/posts/1"),
      () => instagram.fetchContent("https://www.instagram.com/p/a/"),
      () => instagram.fetchProfile("someone"),
      () => tiktok.fetchPostDetail("77"),
      () => reddit.fetchPostByUrl("https://www.reddit.com/r/a/comments/1/b/"),
      () => reddit.fetchSubredditByName("aaa"),
    ];
    const paths: string[] = [];
    for (const call of calls) {
      const [url] = await requestsOf(call);
      expect(sent[0]?.headers.get("x-api-key")).toBe("social-key");
      const { origin, pathname } = new URL(url!);
      expect(origin).toBe("https://social.test");
      paths.push(pathname);
    }

    expect(paths).toEqual([
      "/v1/youtube/video",
      "/v1/youtube/video/transcript",
      "/v1/youtube/channel",
      "/v1/youtube/channel/videos",
      "/v1/youtube/channel/videos",
      "/v1/twitter/tweet",
      "/v1/twitter/profile",
      "/v1/facebook/post",
      "/v1/instagram/post",
      "/v1/instagram/profile",
      "/v1/tiktok/post",
      "/v1/reddit/post",
      "/v1/reddit/subreddit/details",
    ]);
  });

  it("loads the remote assets of each platform without the provider", async () => {
    const services = createServices(SOCIALCRAWL);
    const url = "https://93.184.216.34/asset.jpg";

    expect(
      await requestsOf(() => services.facebook.fetchRemoteAsset(url)),
    ).toEqual([url]);
    expect(
      await requestsOf(() => services.instagram.fetchRemoteAsset(url)),
    ).toEqual([url]);
    expect(
      await requestsOf(() => services.tiktok.fetchRemoteAsset(url)),
    ).toEqual([url]);
    expect(
      await requestsOf(() => services.reddit.fetchRemoteAsset(url)),
    ).toEqual([url]);
    expect(
      await requestsOf(() => services.twitter.fetchRemoteImageAsset(url)),
    ).toEqual([url]);
  });

  it("stops the load of a remote asset with its caller", async () => {
    const services = createServices(SOCIALCRAWL);
    respond = hang;
    const url = "https://93.184.216.34/asset.jpg";

    for (const fetchRemoteAsset of [
      services.facebook.fetchRemoteAsset,
      services.instagram.fetchRemoteAsset,
      services.tiktok.fetchRemoteAsset,
      services.reddit.fetchRemoteAsset,
      services.twitter.fetchRemoteImageAsset,
    ]) {
      sent = [];
      const caller = new AbortController();
      const load = runBoundaryEffect(fetchRemoteAsset(url), caller);
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      caller.abort();
      await expect(load).rejects.toThrow("Request cancelled");
      expect(sent[0]?.signal?.aborted).toBe(true);
    }
  });

  it("sends the first configured X token to the provider", async () => {
    const services = createServices({
      MEMEX_SOCIAL_PROVIDER_MODE: "memex",
      MEMEX_SOCIAL_API_KEY: "memex-key",
      MEMEX_SOCIAL_API_URL: "https://bundler.test",
      X_API_BEARER_TOKEN: " ",
      TWITTER_BOT_BEARER_TOKEN: "bot-token",
      X_BEARER_TOKEN: "x-token",
    });

    await requestsOf(() => services.twitter.fetchTweet("12"));

    expect(sent[0]!.headers.get("x-upstream-bearer-token")).toBe("bot-token");
  });

  it("stops an X request at the configured timeout", async () => {
    const services = createServices({ TWITTER_REQUEST_TIMEOUT_MS: "5" });
    respond = hang;

    await expect(
      runBoundaryEffect(services.twitter.fetchBroadcast("12")),
    ).rejects.toThrow("timed out after 5ms");
  });
});

describe("transcription services", () => {
  const audio = "https://media.test/a.mp3";

  it("uses the URL, the token and the attempt limit of the media service", async () => {
    const services = createServices({
      MEDIA_TRANSCRIPTION_SERVICE_URL: "https://transcribe.test/transcribe",
      MEDIA_TRANSCRIPTION_SERVICE_TOKEN: "media-token",
      MEDIA_TRANSCRIPTION_REQUEST_MAX_ATTEMPTS: "1",
    });
    respond = () => new Response("busy", { status: 503 });

    expect(
      await requestsOf(() =>
        runBoundaryEffect(
          services.mediaTranscription.transcribeMediaUrl(audio),
        ),
      ),
    ).toEqual(["https://transcribe.test/transcribe"]);
    expect(sent[0]!.headers.get("authorization")).toBe("Bearer media-token");
    expect(
      await requestsOf(() =>
        runBoundaryEffect(
          services.mediaTranscription.transcribeMediaBytes({
            bytes: new Uint8Array([1]),
            mimeType: "audio/mpeg",
          }),
        ),
      ),
    ).toHaveLength(1);
  });

  it("stops a media service request at the configured timeout", async () => {
    const services = createServices({
      MEDIA_TRANSCRIPTION_SERVICE_URL: "https://transcribe.test/transcribe",
      MEDIA_TRANSCRIPTION_REQUEST_MAX_ATTEMPTS: "1",
      MEDIA_TRANSCRIPTION_REQUEST_TIMEOUT_MS: "5",
    });
    respond = hang;

    await expect(
      runBoundaryEffect(services.mediaTranscription.transcribeMediaUrl(audio)),
    ).rejects.toThrow();
  });

  it("uses the xAI key and timeout", async () => {
    const services = createServices({
      XAI_API_KEY: "xai-key",
      XAI_SPEECH_TO_TEXT_REQUEST_TIMEOUT_MS: "5",
    });
    respond = hang;

    await expect(
      runBoundaryEffect(services.xaiSpeechToText.transcribeMediaUrl(audio)),
    ).rejects.toThrow();
    expect(sent.map((request) => request.url)).toEqual([
      "https://api.x.ai/v1/stt",
    ]);
    expect(sent[0]!.headers.get("authorization")).toBe("Bearer xai-key");
  });

  it("reads the AssemblyAI key at the first use", async () => {
    const services = createServices();
    vi.stubEnv("ASSEMBLY_AI_API_KEY", "assembly-key");

    expect(
      await requestsOf(() =>
        runBoundaryEffect(
          services.assemblyAI.getTranscriptStatus("transcript-1"),
        ),
      ),
    ).toEqual(["https://api.assemblyai.com/v2/transcript/transcript-1"]);
    expect(sent[0]!.headers.get("authorization")).toBe("assembly-key");
  });
});

describe("account registrations that get no answer", () => {
  const AIRTABLE = {
    AIRTABLE_API_KEY: "airtable-key",
    AIRTABLE_BASE_ID: "base",
    AIRTABLE_TABLE_ID: "table",
  };
  const airtableUser = {
    email: "ada@example.com",
    name: "Ada",
    type: ["memex-user"],
    memexUserId: "user-1",
  };
  const record = { records: [{ id: "record-1" }] };

  afterEach(() => vi.useRealTimers());

  /** Leaves the request with this number open, then waits one minute. */
  async function outcomeOf(
    work: Effect.Effect<void, unknown>,
    silentRequest?: number,
  ) {
    const answer = respond;
    respond = (request, signal) =>
      sent.length === silentRequest
        ? hang(request, signal)
        : answer(request, signal);
    vi.useFakeTimers();
    let outcome: unknown = "still waiting";
    void Effect.runPromise(work).then(
      () => (outcome = "done"),
      (error: unknown) => (outcome = error),
    );
    const requests = sent.length + 1;
    await vi.waitFor(() =>
      expect(sent.length).toBeGreaterThanOrEqual(silentRequest ?? requests),
    );
    await vi.advanceTimersByTimeAsync(60_000);
    return outcome;
  }

  const contact = {
    userId: "user-1",
    email: "ada@example.com",
    name: "Ada",
    profilePicture: null,
    subscribedToChangelog: true,
  };

  it("stops waiting for Featurebase", async () => {
    const services = createServices({ FEATUREBASE_API_KEY: "contact-key" });

    expect(
      await outcomeOf(services.featurebase.upsertContact(contact), 1),
    ).toEqual(new Error("Featurebase did not answer in time"));
  });

  it("aborts requests whose answer stops before its end", async () => {
    const services = createServices({
      ...AIRTABLE,
      FEATUREBASE_API_KEY: "contact-key",
    });
    const stalled = (status: number) => () =>
      new Response(new ReadableStream(), { status });

    respond = stalled(500);
    await outcomeOf(services.featurebase.upsertContact(contact));
    respond = stalled(200);
    await outcomeOf(services.airtable.createOrUpdateUser(airtableUser));

    expect(sent.map(({ signal }) => signal?.aborted)).toEqual([true, true]);
  });

  it.each([
    ["the search", record, 1],
    ["the update", record, 2],
    ["the new record", { records: [] }, 2],
  ])("stops waiting for %s of Airtable", async (_name, found, silent) => {
    const services = createServices(AIRTABLE);
    respond = () => Response.json(found);

    expect(
      await outcomeOf(
        services.airtable.createOrUpdateUser(airtableUser),
        silent,
      ),
    ).toEqual(new Error("Airtable did not answer in time"));
  });
});

describe("background worker runners", () => {
  function requestAll(services: ReturnType<typeof createServices>) {
    return Promise.all([
      requestsOfRunner(() =>
        services.pdfIngestionRunner.initializePdfSource(pdfInput),
      ),
      requestsOfRunner(() =>
        runBoundaryEffect(
          services.autoTaggingBackfillRunner.trigger({ batchId: "batch-1" }),
        ),
      ),
      requestsOfRunner(() =>
        runBoundaryEffect(
          services.saveContentBulkImportRunner.trigger({
            parentRequestId: "request-1",
          }),
        ),
      ),
      requestsOfRunner(() =>
        runBoundaryEffect(
          services.mediaTranscriptionRunner.trigger({
            contentEntityId: "content-1",
            requestIds: ["request-1"],
          }),
        ),
      ),
    ]);
  }
  /** The origin and token of the one request that a runner sends. */
  async function requestsOfRunner(call: () => Promise<unknown>) {
    const before = sent.length;
    const settled = call().catch(() => undefined);
    const request = sent[before];
    await settled;
    return [
      new URL(request!.url).origin,
      request!.headers.get("authorization"),
    ];
  }

  it("sends each run to its own worker", async () => {
    const services = createServices({
      PDF_INGESTION_WORKER_URL: "https://pdf.test",
      AUTO_TAGGING_BACKFILL_WORKER_URL: "https://tagging.test",
      SAVE_CONTENT_BULK_IMPORT_WORKER_URL: "https://import.test",
      MEDIA_TRANSCRIPTION_WORKER_URL: "https://media.test",
      BACKGROUND_WORKERS_URL: "https://workers.test",
      BACKGROUND_WORKER_SERVICE_TOKEN: "worker-token",
    });

    expect(await requestAll(services)).toEqual([
      ["https://pdf.test", "Bearer worker-token"],
      ["https://tagging.test", "Bearer worker-token"],
      ["https://import.test", "Bearer worker-token"],
      ["https://media.test", "Bearer worker-token"],
    ]);
  });

  it.each([
    ["the shared worker", "https://workers.test", "https://workers.test"],
    ["the local worker of the emulator", "", "http://127.0.0.1:8082"],
  ])("falls back to %s", async (_name, shared, origin) => {
    const services = createServices({
      PDF_INGESTION_WORKER_URL: "",
      AUTO_TAGGING_BACKFILL_WORKER_URL: "",
      SAVE_CONTENT_BULK_IMPORT_WORKER_URL: "",
      MEDIA_TRANSCRIPTION_WORKER_URL: "",
      BACKGROUND_WORKERS_URL: shared,
      MEMEX_API_URL: "http://127.0.0.1:54321",
    });

    expect((await requestAll(services)).map(([sentTo]) => sentTo)).toEqual([
      origin,
      origin,
      origin,
      origin,
    ]);
  });
});
