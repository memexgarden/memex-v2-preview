import { lookup } from "node:dns/promises";
import { Effect, Exit } from "effect";
import { runBoundaryEffect } from "../utils/boundary-effect";
import {
  OutboundRequestBlockedError,
  OutboundResponseTooLargeError,
  resolveOutboundDestination,
  type OutboundRequestOptions,
  type SafeOutboundBytesResponse,
  type SafeOutboundDestination,
  type SafeOutboundResponse,
} from "../utils/outbound-request-safety";
import type {
  SafeOutboundRequestServiceInterface,
  SafeOutboundTransport,
} from "./types";

const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_REDIRECTS = 5;
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);
const CROSS_ORIGIN_SAFE_HEADERS = new Set([
  "accept",
  "accept-language",
  "range",
  "user-agent",
]);

// Process-wide, because each deployed function is a separate bundle with its
// own copy of this module, while the server that hosts them installs it once.
const INSTALLED_TRANSPORT_KEY = Symbol.for("memex.safeOutboundTransport");
type TransportRegistry = {
  [INSTALLED_TRANSPORT_KEY]?: SafeOutboundTransport | null;
};

function getInstalledTransport(): SafeOutboundTransport | null {
  return (globalThis as TransportRegistry)[INSTALLED_TRANSPORT_KEY] ?? null;
}

export function setSafeOutboundTransport(
  transport: SafeOutboundTransport | null,
): void {
  (globalThis as TransportRegistry)[INSTALLED_TRANSPORT_KEY] = transport;
}

async function resolveWithSystemDns(hostname: string): Promise<string[]> {
  return (await lookup(hostname, { all: true, verbatim: true })).map(
    (record) => record.address,
  );
}

function abortErrorOf(signal: AbortSignal): unknown {
  return signal.reason !== undefined
    ? signal.reason
    : new DOMException("Outbound request aborted", "AbortError");
}

function isAbortLikeError(error: unknown, expected: unknown): boolean {
  if (error === expected) return true;
  return (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

function raceWithSignal<T>(
  work: Effect.Effect<T, unknown>,
  signal: AbortSignal | undefined,
): Effect.Effect<T, unknown> {
  if (!signal) return work;
  return Effect.gen(function* () {
    if (signal.aborted) {
      return yield* Effect.fail(abortErrorOf(signal));
    }
    const waitForAbort = Effect.callback<never, unknown>((resume) => {
      const onAbort = () => resume(Effect.fail(abortErrorOf(signal)));
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
      return Effect.sync(() => signal.removeEventListener("abort", onAbort));
    });
    return yield* Effect.raceFirst(work, waitForAbort);
  });
}

function withoutCredentialHeaders(headers: Headers): Headers {
  const safeHeaders = new Headers();
  headers.forEach((value, name) => {
    if (CROSS_ORIGIN_SAFE_HEADERS.has(name.toLowerCase())) {
      safeHeaders.set(name, value);
    }
  });
  return safeHeaders;
}

interface OutboundRequestScope {
  readonly controller: AbortController;
  readonly clearHeadersTimeout: () => void;
  readonly cleanup: () => void;
  readonly abortForCleanup: () => void;
  readonly mapFailure: (error: unknown) => unknown;
}

function createOutboundRequestScope(
  options: OutboundRequestOptions,
  extraSignal?: AbortSignal,
): OutboundRequestScope {
  const timeoutMs =
    options.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : options.timeoutMs;
  const headersTimeoutMs = options.headersTimeoutMs ?? timeoutMs;
  const controller = new AbortController();
  let totalTimeout: ReturnType<typeof setTimeout> | undefined;
  let headersTimeout: ReturnType<typeof setTimeout> | undefined;
  let cleanedUp = false;
  let timeoutError: DOMException | undefined;
  let callerAborted = false;
  let callerAbortError: unknown;

  const clearHeadersTimeout = () => {
    if (headersTimeout !== undefined) {
      clearTimeout(headersTimeout);
      headersTimeout = undefined;
    }
  };

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    clearHeadersTimeout();
    if (totalTimeout !== undefined) {
      clearTimeout(totalTimeout);
      totalTimeout = undefined;
    }
    options.signal?.removeEventListener("abort", onCallerAbort);
    extraSignal?.removeEventListener("abort", onExtraAbort);
  };

  const onCallerAbort = () => {
    if (controller.signal.aborted) return;
    callerAborted = true;
    callerAbortError = options.signal
      ? abortErrorOf(options.signal)
      : new DOMException("Outbound request aborted", "AbortError");
    controller.abort(callerAbortError);
  };

  const onExtraAbort = () => {
    if (controller.signal.aborted) return;
    controller.abort(
      extraSignal
        ? abortErrorOf(extraSignal)
        : new DOMException("Outbound request aborted", "AbortError"),
    );
  };

  const triggerTimeout = (error: DOMException) => {
    if (controller.signal.aborted) return;
    timeoutError = error;
    controller.abort(error);
  };

  if (options.signal?.aborted) {
    onCallerAbort();
  } else if (extraSignal?.aborted) {
    onExtraAbort();
  } else {
    options.signal?.addEventListener("abort", onCallerAbort, { once: true });
    extraSignal?.addEventListener("abort", onExtraAbort, { once: true });
    if (timeoutMs !== null) {
      totalTimeout = setTimeout(() => {
        triggerTimeout(
          new DOMException(
            `Outbound request timed out after ${timeoutMs}ms`,
            "TimeoutError",
          ),
        );
      }, timeoutMs);
    }
    if (headersTimeoutMs !== null) {
      headersTimeout = setTimeout(() => {
        triggerTimeout(
          new DOMException(
            `Outbound request headers timed out after ${headersTimeoutMs}ms`,
            "TimeoutError",
          ),
        );
      }, headersTimeoutMs);
    }
  }

  return {
    controller,
    clearHeadersTimeout,
    cleanup,
    abortForCleanup: () => {
      if (!controller.signal.aborted) {
        controller.abort(
          new DOMException("Outbound request aborted", "AbortError"),
        );
      }
    },
    mapFailure: (error: unknown) => {
      if (timeoutError && isAbortLikeError(error, timeoutError)) {
        return timeoutError;
      }
      if (callerAborted && isAbortLikeError(error, callerAbortError)) {
        return callerAbortError;
      }
      return error;
    },
  };
}

function limitResponseBody(params: {
  response: Response;
  url: URL;
  maxResponseBytes: number;
  signal: AbortSignal;
  onFinished: () => void;
  onAbortUnderlying: () => void;
  mapFailure: (error: unknown) => unknown;
}): Response {
  const {
    response,
    maxResponseBytes,
    signal,
    onFinished,
    onAbortUnderlying,
    mapFailure,
  } = params;
  const contentLength = Number.parseInt(
    response.headers.get("content-length") ?? "",
    10,
  );
  if (Number.isFinite(contentLength) && contentLength > maxResponseBytes) {
    response.body?.cancel().catch(() => undefined);
    throw new OutboundResponseTooLargeError();
  }

  let body: ReadableStream<Uint8Array> | null = null;
  if (response.body && !NULL_BODY_STATUSES.has(response.status)) {
    const reader = response.body.getReader();
    let totalBytes = 0;
    let finished = false;
    let streamController: ReadableStreamDefaultController<Uint8Array> | null =
      null;
    const finish = () => {
      if (finished) return;
      finished = true;
      signal.removeEventListener("abort", onAbort);
      onFinished();
    };
    const onAbort = () => {
      const abortError = mapFailure(abortErrorOf(signal));
      finish();
      reader.cancel(abortError).catch(() => undefined);
      try {
        streamController?.error(abortError);
      } catch {
        // Stream may already be closed or errored.
      }
    };
    body = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      },
      async pull(controller) {
        if (finished) return;
        try {
          const { done, value } = await reader.read();
          if (finished) return;
          if (done) {
            finish();
            controller.close();
            return;
          }
          totalBytes += value.byteLength;
          if (totalBytes > maxResponseBytes) {
            finish();
            onAbortUnderlying();
            reader.cancel().catch(() => undefined);
            controller.error(new OutboundResponseTooLargeError());
            return;
          }
          controller.enqueue(value);
        } catch (error) {
          if (finished) return;
          finish();
          reader.cancel().catch(() => undefined);
          controller.error(mapFailure(error));
        }
      },
      cancel(reason) {
        finish();
        onAbortUnderlying();
        return reader.cancel(reason);
      },
    });
  } else {
    response.body?.cancel().catch(() => undefined);
    onFinished();
  }

  const limited = new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
  Object.defineProperty(limited, "url", { value: params.url.toString() });
  return limited;
}

export class SafeOutboundRequestService implements SafeOutboundRequestServiceInterface {
  constructor(
    private readonly fetch: typeof globalThis.fetch,
    private readonly resolveHostname: (
      hostname: string,
    ) => Promise<string[]> = resolveWithSystemDns,
  ) {}

  fetchTextEffect(
    rawUrl: string | URL,
    options: OutboundRequestOptions = {},
  ): Effect.Effect<SafeOutboundResponse, unknown> {
    return this.readResponseEffect(rawUrl, options, (response) =>
      response.text(),
    ).pipe(
      Effect.map(({ response, value }) => ({
        url: new URL(response.url),
        status: response.status,
        headers: response.headers,
        body: value,
      })),
    );
  }

  fetchBytesEffect(
    rawUrl: string | URL,
    options: OutboundRequestOptions = {},
  ): Effect.Effect<SafeOutboundBytesResponse, unknown> {
    return this.readResponseEffect(rawUrl, options, (response) =>
      response.arrayBuffer(),
    ).pipe(
      Effect.map(({ response, value }) => ({
        url: new URL(response.url),
        status: response.status,
        headers: response.headers,
        bytes: new Uint8Array(value),
      })),
    );
  }

  assertAllowedDestinationEffect(
    rawUrl: string | URL,
    options: OutboundRequestOptions = {},
  ): Effect.Effect<void, unknown> {
    return raceWithSignal(
      Effect.tryPromise({
        try: () =>
          resolveOutboundDestination(rawUrl, options, this.resolveHostname),
        catch: (error) => error,
      }).pipe(Effect.asVoid),
      options.signal,
    );
  }

  fetchResponseEffect(
    rawUrl: string | URL,
    options: OutboundRequestOptions = {},
  ): Effect.Effect<Response, unknown> {
    return this.fetchResponseWithScopeEffect(rawUrl, options);
  }

  fetchText(
    rawUrl: string | URL,
    options: OutboundRequestOptions = {},
  ): Promise<SafeOutboundResponse> {
    return runBoundaryEffect(this.fetchTextEffect(rawUrl, options));
  }

  fetchBytes(
    rawUrl: string | URL,
    options: OutboundRequestOptions = {},
  ): Promise<SafeOutboundBytesResponse> {
    return runBoundaryEffect(this.fetchBytesEffect(rawUrl, options));
  }

  assertAllowedDestination(
    rawUrl: string | URL,
    options: OutboundRequestOptions = {},
  ): Promise<void> {
    return runBoundaryEffect(
      this.assertAllowedDestinationEffect(rawUrl, options),
    );
  }

  fetchResponse(
    rawUrl: string | URL,
    options: OutboundRequestOptions = {},
  ): Promise<Response> {
    return runBoundaryEffect(this.fetchResponseEffect(rawUrl, options));
  }

  private readResponseEffect<T>(
    rawUrl: string | URL,
    options: OutboundRequestOptions,
    read: (response: Response) => Promise<T>,
  ): Effect.Effect<{ response: Response; value: T }, unknown> {
    return Effect.acquireUseRelease(
      Effect.sync(() => new AbortController()),
      (bodyAbort) =>
        Effect.gen({ self: this }, function* () {
          const response = yield* this.fetchResponseWithScopeEffect(
            rawUrl,
            options,
            bodyAbort.signal,
          );
          const value = yield* Effect.tryPromise({
            try: () => read(response),
            catch: (error) => error,
          });
          return { response, value };
        }),
      (bodyAbort, exit) =>
        Exit.isFailure(exit)
          ? Effect.sync(() =>
              bodyAbort.abort(
                new DOMException("Outbound request aborted", "AbortError"),
              ),
            )
          : Effect.void,
    );
  }

  private fetchResponseWithScopeEffect(
    rawUrl: string | URL,
    options: OutboundRequestOptions,
    extraSignal?: AbortSignal,
  ): Effect.Effect<Response, unknown> {
    return Effect.acquireUseRelease(
      Effect.sync(() => createOutboundRequestScope(options, extraSignal)),
      (scope) =>
        Effect.gen({ self: this }, function* () {
          if (scope.controller.signal.aborted) {
            return yield* Effect.fail(
              scope.mapFailure(abortErrorOf(scope.controller.signal)),
            );
          }
          const { response, url } = yield* this.followRedirectsEffect(
            rawUrl,
            options,
            scope.controller.signal,
          );
          scope.clearHeadersTimeout();
          return yield* Effect.try({
            try: () =>
              limitResponseBody({
                response,
                url,
                maxResponseBytes:
                  options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
                signal: scope.controller.signal,
                onFinished: scope.cleanup,
                onAbortUnderlying: scope.abortForCleanup,
                mapFailure: scope.mapFailure,
              }),
            catch: (error) => error,
          });
        }).pipe(Effect.mapError((error) => scope.mapFailure(error))),
      (scope, exit) =>
        Exit.isFailure(exit)
          ? Effect.sync(() => {
              scope.cleanup();
              scope.abortForCleanup();
            })
          : Effect.void,
    );
  }

  private followRedirectsEffect(
    rawUrl: string | URL,
    options: OutboundRequestOptions,
    signal: AbortSignal,
  ): Effect.Effect<{ response: Response; url: URL }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
      const resolveDestination = (url: string | URL) =>
        raceWithSignal(
          Effect.tryPromise({
            try: () =>
              resolveOutboundDestination(url, options, this.resolveHostname),
            catch: (error) => error,
          }),
          signal,
        );
      let destination = yield* resolveDestination(rawUrl);
      let headers = new Headers(options.headers);

      for (
        let redirectCount = 0;
        redirectCount <= maxRedirects;
        redirectCount++
      ) {
        const response = yield* this.sendEffect(destination, {
          method: options.method ?? "GET",
          headers,
          redirect: "manual",
          signal,
        });
        if (
          response.status < 300 ||
          response.status >= 400 ||
          response.status === 304
        ) {
          return { response, url: destination.url };
        }

        yield* Effect.tryPromise({
          try: () => response.body?.cancel() ?? Promise.resolve(),
          catch: () => undefined,
        }).pipe(Effect.ignore);
        const location = response.headers.get("location");
        if (!location) {
          return yield* Effect.fail(
            new Error("Outbound redirect is missing a destination"),
          );
        }
        if (redirectCount === maxRedirects) {
          return yield* Effect.fail(
            new Error("Outbound request exceeded redirect limit"),
          );
        }

        const nextUrl = yield* Effect.try({
          try: () => new URL(location, destination.url),
          catch: (error) => error,
        });
        if (
          destination.url.protocol === "https:" &&
          nextUrl.protocol !== "https:"
        ) {
          return yield* Effect.fail(new OutboundRequestBlockedError());
        }
        const nextDestination = yield* resolveDestination(nextUrl);
        if (nextDestination.url.origin !== destination.url.origin) {
          headers = withoutCredentialHeaders(headers);
        }
        destination = nextDestination;
      }

      return yield* Effect.fail(
        new Error("Outbound request exceeded redirect limit"),
      );
    });
  }

  private sendEffect(
    destination: SafeOutboundDestination,
    init: RequestInit,
  ): Effect.Effect<Response, unknown> {
    const transport = getInstalledTransport();
    if (transport && destination.addresses.length > 0) {
      if (transport.effect) {
        return transport.effect(destination.url, init, destination.addresses);
      }
      return Effect.tryPromise({
        try: () => transport(destination.url, init, destination.addresses),
        catch: (error) => error,
      });
    }
    return Effect.tryPromise({
      try: () => this.fetch(destination.url, init),
      catch: (error) => error,
    });
  }
}
