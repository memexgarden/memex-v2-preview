import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { Cause, Effect, Exit } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ONE_PIXEL_PNG_BYTES } from "../../core/tests/test-service-images";
import { TWEET_FIXTURE_ID } from "../testing/fixtures";
import { TwitterService } from "./twitter-service";

const RAW_TWTTRAPI_TWEET_FIXTURE_PATH = resolve(
  __dirname,
  "../testing/twttrapi/tweet-2033205282717741395.json.gz.base64",
);

function loadRawTwttrApiTweetJson(): string {
  return gunzipSync(
    Buffer.from(
      readFileSync(RAW_TWTTRAPI_TWEET_FIXTURE_PATH, "utf8").trim(),
      "base64",
    ),
  ).toString("utf8");
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("TwitterService", () => {
  it("keeps Effect operations lazy and preserves the social-provider adapter guard", async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal("fetch", fetchMock);
    const service = new TwitterService({ rapidApiKey: "test-key" });

    const rapidEffect = service.fetchTweetEffect(TWEET_FIXTURE_ID, {
      provider: "rapidapi",
    });
    const nonRapidEffect = service.fetchTweetEffect(TWEET_FIXTURE_ID);
    expect(fetchMock).not.toHaveBeenCalled();

    await expect(Effect.runPromise(nonRapidEffect)).rejects.toThrow(
      `Twitter post acquisition for ${TWEET_FIXTURE_ID} must be supplied by the configured social-provider adapter`,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rapidEffect).toBeDefined();
  });

  it("releases the attempt timeout timer before waiting for the 429 retry backoff", async () => {
    vi.useFakeTimers();
    const rawTweetJson = loadRawTwttrApiTweetJson();
    const attempt1Done = Promise.withResolvers<void>();
    let attempts = 0;

    vi.stubGlobal("fetch", async () => {
      attempts += 1;
      if (attempts === 1) {
        queueMicrotask(() => attempt1Done.resolve());
        return new Response("rate limited", { status: 429 });
      }
      return new Response(rawTweetJson, {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const service = new TwitterService({
      rapidApiKey: "test-key",
      requestTimeoutMs: 15_000,
    });
    const pending = Effect.runPromise(
      service.fetchTweetEffect(TWEET_FIXTURE_ID, { provider: "rapidapi" }),
    );

    await attempt1Done.promise;
    // Flush microtasks so attempt 1's response.text() finishes and enters the 2s sleep.
    await vi.advanceTimersByTimeAsync(0);
    // Only the 2,000ms retry sleep timer should remain; attempt 1's 15s timeout is already released.
    expect(attempts).toBe(1);
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(2_000);
    const result = (await pending) as {
      result?: { tweetResult?: { result?: { rest_id?: string } } };
    };
    expect(attempts).toBe(2);
    expect(result.result?.tweetResult?.result?.rest_id).toBe(TWEET_FIXTURE_ID);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels the 429 retry backoff timer on caller interruption without issuing a second attempt", async () => {
    vi.useFakeTimers();
    let attempts = 0;

    vi.stubGlobal("fetch", async () => {
      attempts += 1;
      return new Response("rate limited", { status: 429 });
    });

    const service = new TwitterService({
      rapidApiKey: "test-key",
      requestTimeoutMs: 15_000,
    });
    const caller = new AbortController();
    const pending = Effect.runPromiseExit(
      service.fetchTweetEffect(TWEET_FIXTURE_ID, { provider: "rapidapi" }),
      { signal: caller.signal },
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(1);
    expect(vi.getTimerCount()).toBe(1);

    caller.abort();
    const exit = await pending;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(attempts).toBe(1);
  });

  it("distinguishes request timeout from caller interruption and clears timers", async () => {
    vi.useFakeTimers();
    let lastSignal: AbortSignal | undefined;
    vi.stubGlobal("fetch", (_url: string | URL, init?: RequestInit) => {
      lastSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      });
    });

    const service = new TwitterService({
      rapidApiKey: "test-key",
      requestTimeoutMs: 100,
    });

    const timedOut = Effect.runPromise(
      service.fetchTweetEffect(TWEET_FIXTURE_ID, { provider: "rapidapi" }),
    );
    const timeoutAssertion = expect(timedOut).rejects.toThrow(
      "Twitter RapidAPI fetchTweet request timed out after 100ms",
    );
    await vi.advanceTimersByTimeAsync(100);
    await timeoutAssertion;
    expect(vi.getTimerCount()).toBe(0);

    const caller = new AbortController();
    const interrupted = Effect.runPromiseExit(
      service.fetchTweetEffect(TWEET_FIXTURE_ID, { provider: "rapidapi" }),
      { signal: caller.signal },
    );
    await vi.advanceTimersByTimeAsync(10);
    caller.abort();

    const exit = await interrupted;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    expect(lastSignal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels response bodies on resolveTcoUrl and supports cancellation on image fetches", async () => {
    vi.useFakeTimers();
    let tcoBodyCancelled = false;
    let imageSignal: AbortSignal | undefined;
    const imageStarted = Promise.withResolvers<void>();

    vi.stubGlobal("fetch", (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("https://t.co/")) {
        const body = new ReadableStream<Uint8Array>({
          cancel() {
            tcoBodyCancelled = true;
          },
        });
        const response = new Response(body, { status: 200 });
        Object.defineProperty(response, "url", {
          value: "https://x.com/signulll/status/2033205282717741395",
        });
        return Promise.resolve(response);
      }
      if (url === "https://pbs.twimg.com/media/valid.png") {
        return Promise.resolve(
          new Response(ONE_PIXEL_PNG_BYTES, {
            status: 200,
            headers: { "content-type": "image/png; charset=binary" },
          }),
        );
      }
      imageSignal = init?.signal ?? undefined;
      imageStarted.resolve();
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      });
    });

    const service = new TwitterService({});
    const resolved = await Effect.runPromise(
      service.resolveTcoUrlEffect("https://t.co/example"),
    );
    expect(resolved).toBe("https://x.com/signulll/status/2033205282717741395");
    expect(tcoBodyCancelled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    const image = await Effect.runPromise(
      service.fetchRemoteImageAssetEffect(
        "https://pbs.twimg.com/media/valid.png",
      ),
    );
    expect(image.contentType).toBe("image/png");
    expect(
      Buffer.from(image.bytes).equals(Buffer.from(ONE_PIXEL_PNG_BYTES)),
    ).toBe(true);

    const caller = new AbortController();
    const pendingImage = Effect.runPromiseExit(
      service.fetchRemoteImageAssetEffect(
        "https://pbs.twimg.com/media/slow.png",
      ),
      { signal: caller.signal },
    );
    await imageStarted.promise;
    caller.abort();
    const exit = await pendingImage;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    expect(imageSignal?.aborted).toBe(true);
  });

  it("stops an image download that gets no answer", async () => {
    vi.useFakeTimers();
    let imageSignal: AbortSignal | null | undefined;
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      imageSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        imageSignal?.addEventListener("abort", () =>
          reject(imageSignal?.reason),
        );
      });
    });
    let outcome: unknown = "still waiting";
    void Effect.runPromise(
      new TwitterService({}).fetchRemoteImageAssetEffect(
        "https://pbs.twimg.com/media/slow.png",
      ),
    ).catch((error: unknown) => (outcome = error));

    await vi.advanceTimersByTimeAsync(60_000);

    expect(outcome).toEqual(
      new Error("Twitter image request timed out after 15000ms"),
    );
    expect(imageSignal?.aborted).toBe(true);
  });
});
