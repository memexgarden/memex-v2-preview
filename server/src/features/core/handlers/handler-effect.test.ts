import { Effect } from "effect";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BackendSentryService } from "../../error-handling/services/backend-sentry-service";
import {
  isRequestDisconnectError,
  RequestCancelledError,
} from "../utils/boundary-effect";
import { writeWebResponse } from "../utils/node-http";
import {
  bindResponseStreamToSignal,
  runFunctionHandler,
  runHandlerEffect,
  shouldCancelHandlerOnDisconnect,
} from "./handler-effect";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("handler-effect boundary", () => {
  it("runs Effect-returning and Promise-returning unary handlers and preserves expected error mapping", async () => {
    const request = new Request("http://127.0.0.1/prices", { method: "POST" });

    const effectResult = await runFunctionHandler({
      handler: (input: { value: number }) =>
        Effect.succeed({ doubled: input.value * 2 }),
      input: { value: 21 },
      deps: { request },
    });
    expect(effectResult).toEqual({ doubled: 42 });

    const promiseResult = await runFunctionHandler({
      handler: async (input: { value: number }) => ({
        tripled: input.value * 3,
      }),
      input: { value: 7 },
      deps: { request },
    });
    expect(promiseResult).toEqual({ tripled: 21 });

    const domainError = Object.assign(new Error("Invalid payload"), {
      httpStatus: 422,
      errorCode: "invalid_payload",
      provider: "memex",
    });
    await expect(
      runFunctionHandler({
        handler: () => Effect.fail(domainError),
        input: {},
        deps: { request },
      }),
    ).rejects.toBe(domainError);
  });

  it("cancels read Effects on caller disconnect and drops RequestCancelledError from Sentry", async () => {
    const controller = new AbortController();
    const request = new Request("http://127.0.0.1/get-view", {
      method: "POST",
      signal: controller.signal,
    });
    const started = Promise.withResolvers<void>();
    const interrupted = Promise.withResolvers<void>();

    const pending = runFunctionHandler({
      handler: () =>
        Effect.suspend(() => {
          started.resolve();
          return Effect.never;
        }).pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              interrupted.resolve();
            }),
          ),
        ),
      input: {},
      deps: { request },
      options: { demoAccess: "read" },
    });

    await started.promise;
    controller.abort();

    const error = await pending.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RequestCancelledError);
    expect((error as RequestCancelledError).httpStatus).toBe(499);
    await interrupted.promise;

    // An internal AbortError when the caller is still connected must remain an active failure.
    const activeRequest = new Request("http://127.0.0.1/get-view", {
      method: "GET",
    });
    const internalAbort = new DOMException("Upstream aborted", "AbortError");
    expect(isRequestDisconnectError(internalAbort, activeRequest.signal)).toBe(
      false,
    );
    await expect(
      runHandlerEffect(Effect.fail(internalAbort), activeRequest),
    ).rejects.toBe(internalAbort);

    // Backend Sentry must drop client-disconnect RequestCancelledError noise.
    const sentry = new BackendSentryService({
      dsn: "https://public@example.invalid/1",
      isEnabled: () => true,
      getEnvironment: () => "test",
    });
    await expect(
      Effect.runPromise(
        sentry.captureExceptionAndFlush(error, {
          context: "handler-effect-test",
        }),
      ),
    ).resolves.toBe(false);
  });

  it("keeps accepted mutations running across client disconnect (Rule W) while rejecting pre-disconnected calls", async () => {
    expect(shouldCancelHandlerOnDisconnect({ method: "POST" }, undefined)).toBe(
      false,
    );
    expect(
      shouldCancelHandlerOnDisconnect(
        { method: "POST" },
        { demoAccess: "read" },
      ),
    ).toBe(true);
    expect(shouldCancelHandlerOnDisconnect({ method: "GET" }, undefined)).toBe(
      true,
    );

    const neverCalled = vi.fn(() => Effect.succeed({ saved: true }));
    await expect(
      runFunctionHandler({
        handler: neverCalled,
        input: {},
        deps: {
          request: new Request("http://127.0.0.1/save", {
            method: "POST",
            signal: AbortSignal.abort(),
          }),
        },
      }),
    ).rejects.toBeInstanceOf(RequestCancelledError);
    expect(neverCalled).not.toHaveBeenCalled();

    const controller = new AbortController();
    const request = new Request("http://127.0.0.1/save", {
      method: "POST",
      signal: controller.signal,
    });
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let interrupted = false;
    let persisted = false;

    const pending = runFunctionHandler({
      handler: () =>
        Effect.gen(function* () {
          started.resolve();
          yield* Effect.promise(() => release.promise);
          persisted = true;
          return { saved: true };
        }).pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              interrupted = true;
            }),
          ),
        ),
      input: {},
      deps: { request },
    });

    await started.promise;
    controller.abort();
    release.resolve();

    await expect(pending).resolves.toEqual({ saved: true });
    expect(interrupted).toBe(false);
    expect(persisted).toBe(true);
  });

  it("cancels bound streaming responses immediately on signal abort and skips aborted targets in writeWebResponse", async () => {
    const controller = new AbortController();
    let cancelled = false;
    const source = new Response(
      new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.enqueue(new TextEncoder().encode("chunk-1\n"));
        },
        cancel() {
          cancelled = true;
        },
      }),
      { headers: { "Content-Type": "application/x-ndjson" } },
    );

    const bound = bindResponseStreamToSignal(source, controller.signal);
    const reader = bound.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe("chunk-1\n");

    controller.abort();
    const next = await reader.read();
    expect(next.done).toBe(true);
    expect(cancelled).toBe(true);
    reader.releaseLock();

    let preAbortedCancelled = false;
    let headersSentAfterWrite = true;
    const done = Promise.withResolvers<void>();
    const server = http.createServer((_req, res) => {
      const preAbortedResponse = new Response(
        new ReadableStream<Uint8Array>({
          cancel() {
            preAbortedCancelled = true;
          },
        }),
        { headers: { "X-Should-Not-Send": "1" } },
      );
      void writeWebResponse({
        requestMethod: "POST",
        source: preAbortedResponse,
        target: res,
        signal: AbortSignal.abort(),
      }).then(() => {
        headersSentAfterWrite = res.headersSent;
        res.writeHead(204);
        res.end();
        done.resolve();
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const { port } = server.address() as AddressInfo;
    try {
      const control = await fetch(`http://127.0.0.1:${port}/`, {
        method: "POST",
      });
      await done.promise;
      expect(control.status).toBe(204);
      expect(control.headers.get("x-should-not-send")).toBeNull();
      expect(preAbortedCancelled).toBe(true);
      expect(headersSentAfterWrite).toBe(false);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
