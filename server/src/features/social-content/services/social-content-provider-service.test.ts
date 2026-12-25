import { AsyncLocalStorage } from "node:async_hooks";
import { inspect } from "node:util";
import { afterEach, assert, expect, it, vi } from "vitest";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "~/features/core/utils/boundary-effect";
import { SocialContentProviderError } from "../utils/provider-config";
import { createProviderResponseTape } from "../utils/provider-response-tape";
import post from "./instagram-post-flat-neuranne.fixture.json";
import { SocialContentProviderService } from "./social-content-provider-service";

const operation = "instagram-post";
const input = { url: post.data.item.url };
const requestTimeoutMs = 1_000;

function setup(mode: "memex" | "socialcrawl" = "memex") {
  const tape = createProviderResponseTape(new AsyncLocalStorage());
  const provider = new SocialContentProviderService({
    responseTape: tape,
    config: {
      mode,
      baseUrl: "http://127.0.0.1",
      apiKey: "test",
      operations: [operation],
      requestTimeoutMs,
    },
  });
  const transport = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json(post));
  return { provider, tape, transport };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("returns the captured post after a successful read", async () => {
  const { provider } = setup();
  await expect(
    runBoundaryEffect(provider.acquire(operation, input)),
  ).resolves.toEqual(post.data);
});

it.each([
  [401, "authentication_failed"],
  [403, "authentication_failed"],
  [404, "not_found"],
  [429, "rate_limited"],
  [503, "provider_unavailable"],
] as const)(
  "keeps HTTP %i actionable without recording the response body",
  async (status, code) => {
    const { provider, tape, transport } = setup();
    transport.mockResolvedValue(
      Response.json(post, { status, headers: { "Retry-After": "60" } }),
    );
    const expected = {
      code,
      message: `Social-content provider failed ${operation} (${status})`,
      retryAfterSeconds: 60,
    };
    const { recording } = await tape.recordProviderResponses(
      "memex",
      async () => {
        await expect(
          runBoundaryEffect(provider.acquire(operation, input)),
        ).rejects.toMatchObject(expected);
      },
    );
    expect(recording.responses).toEqual([
      expect.objectContaining({ ok: false, error: expected }),
    ]);
    await expect(
      tape.replayProviderResponses(recording, () =>
        runBoundaryEffect(provider.acquire(operation, input)),
      ),
    ).rejects.toBeInstanceOf(SocialContentProviderError);
  },
);

it("keeps provider rejection details out of the error", async () => {
  const { provider, transport } = setup("socialcrawl");
  transport.mockResolvedValue(
    Response.json({ success: false, error: { message: post.data.item.text } }),
  );
  await expect(
    runBoundaryEffect(provider.acquire(operation, input)),
  ).rejects.toMatchObject({
    code: "provider_unavailable",
    message: "Social-content provider rejected the request",
  });
});

it("keeps malformed response text out of the parser cause", async () => {
  const { provider, transport } = setup();
  transport.mockResolvedValue(new Response(post.data.item.text));
  const error = await runBoundaryEffect(
    provider.acquire(operation, input),
  ).catch((cause: unknown) => cause);
  expect(error).toMatchObject({
    code: "invalid_response",
    cause: expect.any(SyntaxError),
  });
  expect(inspect(error)).not.toContain(post.data.item.text.slice(0, 8));
});

it("preserves a transport abort before the deadline as an active failure", async () => {
  const { provider, transport } = setup();
  const cause = new DOMException("Aborted", "AbortError");
  transport.mockRejectedValue(cause);
  const error = await runBoundaryEffect(
    provider.acquire(operation, input),
  ).catch((failure: unknown) => failure);
  expect(error).toMatchObject({
    code: "provider_unavailable",
    message: `Social-content provider request failed for ${operation}`,
  });
  assert.instanceOf(error, SocialContentProviderError);
  expect(error.cause).toBe(cause);
});

it("skips the request when its owner has already cancelled", async () => {
  const { provider, transport } = setup();
  const work = provider.acquire(operation, input);
  await expect(
    runBoundaryEffect(work, { signal: AbortSignal.abort() }),
  ).rejects.toBeInstanceOf(RequestCancelledError);
  expect(transport).not.toHaveBeenCalled();
});

it.each(["fetch", "body"])(
  "cancels the transport during %s without recording a failure",
  async (phase) => {
    const { provider, tape, transport } = setup("socialcrawl");
    const owner = new AbortController();
    const started = Promise.withResolvers<AbortSignal>();
    transport.mockImplementation(async (_, init) => {
      const signal = init?.signal;
      if (!signal) throw new Error("Missing transport signal");
      const wait = <T>() => {
        started.resolve(signal);
        return new Promise<T>((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
      };
      if (phase === "fetch") return wait<Response>();
      const response = Response.json(post);
      vi.spyOn(response, "text").mockImplementation(() => wait<string>());
      return response;
    });
    const { recording } = await tape.recordProviderResponses(
      "socialcrawl",
      async () => {
        const pending = runBoundaryEffect(provider.acquire(operation, input), {
          signal: owner.signal,
        });
        const signal = await started.promise;
        owner.abort();
        await expect(pending).rejects.toBeInstanceOf(RequestCancelledError);
        expect(signal.aborted).toBe(true);
      },
    );
    expect(recording.responses).toEqual([]);
  },
);

it.each(["fetch", "body"])(
  "rejects late data when the deadline expires during %s",
  async (phase) => {
    vi.useFakeTimers();
    const { provider, transport } = setup();
    const response = Response.json(post);
    const release = Promise.withResolvers<void>();
    if (phase === "fetch") {
      transport.mockReturnValue(release.promise.then(() => response));
    } else {
      vi.spyOn(response, "text").mockReturnValue(
        release.promise.then(() => JSON.stringify(post)),
      );
      transport.mockResolvedValue(response);
    }
    const pending = expect(
      runBoundaryEffect(provider.acquire(operation, input)),
    ).rejects.toMatchObject({
      code: "provider_unavailable",
      message: `Social-content provider timed out after ${requestTimeoutMs}ms`,
    });
    await vi.advanceTimersByTimeAsync(requestTimeoutMs);
    release.resolve();
    await pending;
    expect(transport.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  },
);
