import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Cause, Effect, Exit } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OutboundRequestBlockedError,
  OutboundResponseTooLargeError,
} from "../utils/outbound-request-safety";
import { nodePinnedOutboundTransport } from "../utils/safe-outbound-node-transport";
import {
  SafeOutboundRequestService,
  setSafeOutboundTransport,
} from "./safe-outbound-request-service";

const PUBLIC_DNS = async () => ["93.184.216.34"];

afterEach(() => {
  setSafeOutboundTransport(null);
  vi.useRealTimers();
});

describe("SafeOutboundRequestService", () => {
  it("keeps Effect operations lazy until executed", async () => {
    let dnsCalls = 0;
    let fetchCalls = 0;
    const service = new SafeOutboundRequestService(
      async () => {
        fetchCalls += 1;
        return new Response("hello");
      },
      async () => {
        dnsCalls += 1;
        return ["93.184.216.34"];
      },
    );

    const textEffect = service.fetchTextEffect("https://example.com/a");
    const bytesEffect = service.fetchBytesEffect("https://example.com/b");

    expect(dnsCalls).toBe(0);
    expect(fetchCalls).toBe(0);

    const result = await Effect.runPromise(textEffect);
    expect(result.body).toBe("hello");
    expect(dnsCalls).toBe(1);
    expect(fetchCalls).toBe(1);

    const bytesResult = await Effect.runPromise(bytesEffect);
    expect(new TextDecoder().decode(bytesResult.bytes)).toBe("hello");
  });

  it("propagates Effect interruption to in-flight body readers and cleans up timers", async () => {
    vi.useFakeTimers();
    let capturedSignal: AbortSignal | undefined;
    let bodyCancelled = false;
    const bodyPullStarted = Promise.withResolvers<void>();

    const service = new SafeOutboundRequestService(async (_url, init) => {
      capturedSignal = init?.signal ?? undefined;
      const body = new ReadableStream<Uint8Array>({
        pull() {
          bodyPullStarted.resolve();
          return new Promise<void>(() => undefined);
        },
        cancel() {
          bodyCancelled = true;
        },
      });
      return new Response(body, { status: 200 });
    }, PUBLIC_DNS);

    const caller = new AbortController();
    const pending = Effect.runPromiseExit(
      service.fetchTextEffect("https://example.com/stream", {
        timeoutMs: 10_000,
      }),
      { signal: caller.signal },
    );

    await bodyPullStarted.promise;
    expect(vi.getTimerCount()).toBe(1);

    caller.abort();
    const exit = await pending;

    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    expect(capturedSignal?.aborted).toBe(true);
    expect(bodyCancelled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps headers and total timeouts distinct from caller AbortSignal cancellation", async () => {
    vi.useFakeTimers();
    const service = new SafeOutboundRequestService((_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      });
    }, PUBLIC_DNS);

    const headersTimeoutPromise = Effect.runPromise(
      service.fetchResponseEffect("https://example.com/slow-headers", {
        headersTimeoutMs: 50,
        timeoutMs: 500,
      }),
    );
    const headersTimeoutAssertion = expect(
      headersTimeoutPromise,
    ).rejects.toMatchObject({
      name: "TimeoutError",
      message: "Outbound request headers timed out after 50ms",
    });
    await vi.advanceTimersByTimeAsync(50);
    await headersTimeoutAssertion;
    expect(vi.getTimerCount()).toBe(0);

    const callerAbort = new AbortController();
    const callerAbortPromise = Effect.runPromise(
      service.fetchResponseEffect("https://example.com/caller-abort", {
        timeoutMs: 500,
        signal: callerAbort.signal,
      }),
    );
    const callerAbortAssertion = expect(
      callerAbortPromise,
    ).rejects.toMatchObject({
      name: "AbortError",
    });
    await Promise.resolve();
    callerAbort.abort(new DOMException("Caller stopped", "AbortError"));
    await callerAbortAssertion;
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    { ending: "refuses the response", isRefused: true },
    { ending: "stops during the read", isRefused: false },
  ])("cancels the body when the reader $ending", async ({ isRefused }) => {
    const bodyCancelled = Promise.withResolvers<void>();
    const reading = Promise.withResolvers<void>();
    const service = new SafeOutboundRequestService(
      async () =>
        new Response(
          new ReadableStream({ cancel: () => bodyCancelled.resolve() }),
        ),
      PUBLIC_DNS,
    );
    const caller = new AbortController();
    const exit = Effect.runPromiseExit(
      service.readResponseEffect("https://example.com/", {}, (response) => {
        if (isRefused) return Effect.fail(new Error("refused"));
        reading.resolve();
        return Effect.promise(() => response.text());
      }),
      { signal: caller.signal },
    );
    if (!isRefused) {
      await reading.promise;
      caller.abort();
    }

    expect(Exit.isFailure(await exit)).toBe(true);
    await bodyCancelled.promise;
  });

  it("keeps total body timeout distinct from caller abort and cancels the body reader", async () => {
    vi.useFakeTimers();
    let readerCancelled = false;
    const pullStarted = Promise.withResolvers<void>();

    const service = new SafeOutboundRequestService(async () => {
      const body = new ReadableStream<Uint8Array>({
        pull() {
          pullStarted.resolve();
          return new Promise<void>(() => undefined);
        },
        cancel() {
          readerCancelled = true;
        },
      });
      return new Response(body, { status: 200 });
    }, PUBLIC_DNS);

    const pending = Effect.runPromise(
      service.fetchBytesEffect("https://example.com/slow-body", {
        timeoutMs: 200,
        headersTimeoutMs: 50,
      }),
    );
    const assertion = expect(pending).rejects.toMatchObject({
      name: "TimeoutError",
      message: "Outbound request timed out after 200ms",
    });

    await pullStarted.promise;
    await vi.advanceTimersByTimeAsync(200);
    await assertion;
    expect(readerCancelled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cleans up timers and intermediate bodies on redirects, byte limits, and blocked downgrades", async () => {
    vi.useFakeTimers();
    let redirectBodyCancelled = false;
    const seenHeaders: Headers[] = [];

    const service = new SafeOutboundRequestService(async (url, init) => {
      seenHeaders.push(new Headers(init?.headers));
      const target = String(url);
      if (target === "https://origin-a.example/start") {
        const redirectBody = new ReadableStream<Uint8Array>({
          cancel() {
            redirectBodyCancelled = true;
          },
        });
        return new Response(redirectBody, {
          status: 302,
          headers: { location: "https://origin-b.example/final" },
        });
      }
      if (target === "https://origin-a.example/downgrade") {
        return new Response(null, {
          status: 302,
          headers: { location: "http://origin-b.example/insecure" },
        });
      }
      if (target === "https://origin-a.example/large") {
        return new Response("1234567890", { status: 200 });
      }
      return new Response("ok", { status: 200 });
    }, PUBLIC_DNS);

    const response = await Effect.runPromise(
      service.fetchTextEffect("https://origin-a.example/start", {
        headers: {
          Authorization: "Bearer secret",
          Accept: "text/plain",
        },
      }),
    );
    expect(response.body).toBe("ok");
    expect(redirectBodyCancelled).toBe(true);
    expect(seenHeaders[0]?.get("authorization")).toBe("Bearer secret");
    expect(seenHeaders[1]?.get("authorization")).toBeNull();
    expect(seenHeaders[1]?.get("accept")).toBe("text/plain");
    expect(vi.getTimerCount()).toBe(0);

    await expect(
      Effect.runPromise(
        service.fetchTextEffect("https://origin-a.example/downgrade"),
      ),
    ).rejects.toBeInstanceOf(OutboundRequestBlockedError);
    expect(vi.getTimerCount()).toBe(0);

    await expect(
      Effect.runPromise(
        service.fetchBytesEffect("https://origin-a.example/large", {
          maxResponseBytes: 4,
        }),
      ),
    ).rejects.toBeInstanceOf(OutboundResponseTooLargeError);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("propagates cancellation through the installed pinned Node transport", async () => {
    const requestArrived = Promise.withResolvers<void>();
    const socketClosed = Promise.withResolvers<void>();
    const server: Server = createServer((req, _res) => {
      req.socket.once("close", () => socketClosed.resolve());
      requestArrived.resolve();
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;

    try {
      setSafeOutboundTransport(nodePinnedOutboundTransport);
      // Pin a public-looking hostname directly to loopback through the transport
      // with a custom resolver that returns 127.0.0.1 only for this transport test.
      const transportEffect = nodePinnedOutboundTransport.effect!;
      const caller = new AbortController();
      const pending = Effect.runPromiseExit(
        transportEffect(
          new URL(`http://pinned.test:${port}/hang`),
          { method: "GET" },
          ["127.0.0.1"],
        ),
        { signal: caller.signal },
      );

      await requestArrived.promise;
      caller.abort();

      const exit = await pending;
      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
        true,
      );
      await socketClosed.promise;
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
