import type { LookupFunction } from "node:net";
import { isIP } from "node:net";
import {
  request as requestHttp,
  type ClientRequest,
  type IncomingMessage,
} from "node:http";
import { request as requestHttps } from "node:https";
import { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { Effect } from "effect";
import type {
  SafeOutboundTransport,
  SafeOutboundTransportEffect,
} from "../services/types";
import { runBoundaryEffect } from "./boundary-effect";

const NULL_BODY_STATUSES = new Set([204, 205, 304]);

function toAbortError(signal: AbortSignal): unknown {
  return signal.reason !== undefined
    ? signal.reason
    : new DOMException("Outbound request aborted", "AbortError");
}

function toDestroyError(reason: unknown): Error | undefined {
  if (reason === undefined) return undefined;
  return reason instanceof Error
    ? reason
    : new DOMException(String(reason), "AbortError");
}

function decodeBody(
  upstream: IncomingMessage,
  headers: Headers,
): { stream: Readable; cleanup: () => void } {
  const encoding = headers.get("content-encoding")?.trim().toLowerCase();
  const decoder =
    encoding === "gzip"
      ? createGunzip()
      : encoding === "br"
        ? createBrotliDecompress()
        : encoding === "deflate"
          ? createInflate()
          : null;
  if (!decoder) {
    return {
      stream: upstream,
      cleanup: () => {
        if (!upstream.destroyed) upstream.destroy();
      },
    };
  }

  headers.delete("content-encoding");
  headers.delete("content-length");
  const onUpstreamError = (error: Error) => decoder.destroy(error);
  const onDecoderClose = () => {
    upstream.off("error", onUpstreamError);
    if (!upstream.destroyed) upstream.destroy();
  };
  upstream.on("error", onUpstreamError);
  decoder.once("close", onDecoderClose);
  upstream.pipe(decoder);
  return {
    stream: decoder,
    cleanup: () => {
      upstream.off("error", onUpstreamError);
      decoder.off("close", onDecoderClose);
      if (!decoder.destroyed) decoder.destroy();
      if (!upstream.destroyed) upstream.destroy();
    },
  };
}

/**
 * Binds each connection to the validated address, so the name can't resolve
 * somewhere else between the check and the connection. Node only.
 */
export const nodePinnedOutboundTransportEffect: SafeOutboundTransportEffect = (
  url,
  init,
  addresses,
) =>
  Effect.callback<Response, unknown>((resume) => {
    const signal = init.signal ?? undefined;
    if (signal?.aborted) {
      resume(Effect.fail(toAbortError(signal)));
      return;
    }

    const address =
      addresses.find((candidate) => isIP(candidate) === 4) ?? addresses[0];
    if (!address) {
      resume(Effect.fail(new Error("No validated outbound address available")));
      return;
    }
    const family = isIP(address);
    const lookup: LookupFunction = (_hostname, options, callback) => {
      if (options.all) {
        callback(null, [{ address, family }]);
        return;
      }
      callback(null, address, family);
    };
    const send = url.protocol === "https:" ? requestHttps : requestHttp;
    const headers: Record<string, string> = {
      "accept-encoding": "gzip, deflate, br",
    };
    new Headers(init.headers).forEach((value, name) => {
      if (name !== "accept-encoding") {
        headers[name] = value;
      }
    });

    let settled = false;
    let activeUpstream: IncomingMessage | null = null;
    let activeBodyStream: Readable | null = null;
    let cleanupDecodedBody: (() => void) | null = null;
    let upstreamRequest: ClientRequest | null = null;
    const ignoreError = () => undefined;

    const detachSignal = () => {
      signal?.removeEventListener("abort", onAbort);
    };

    const silenceRequestErrors = () => {
      if (!upstreamRequest) return;
      upstreamRequest.off("error", onRequestError);
      // Keep a no-op error listener so late socket resets never emit uncaught errors.
      upstreamRequest.on("error", ignoreError);
    };

    const destroyAll = (reason?: unknown) => {
      detachSignal();
      const destroyError = toDestroyError(reason);
      if (activeBodyStream && !activeBodyStream.destroyed) {
        activeBodyStream.destroy(destroyError);
      }
      cleanupDecodedBody?.();
      if (activeUpstream && !activeUpstream.destroyed) {
        activeUpstream.destroy(destroyError);
      }
      silenceRequestErrors();
      if (upstreamRequest && !upstreamRequest.destroyed) {
        upstreamRequest.destroy();
      }
    };

    const onAbort = () => {
      const abortError = signal
        ? toAbortError(signal)
        : new DOMException("Outbound request aborted", "AbortError");
      if (!settled) {
        settled = true;
        destroyAll();
        resume(Effect.fail(abortError));
        return;
      }
      destroyAll(abortError);
    };

    const onRequestError = (error: Error) => {
      if (!settled) {
        settled = true;
        destroyAll();
        resume(Effect.fail(error));
        return;
      }
      destroyAll(error);
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    upstreamRequest = send(
      url,
      {
        method: init.method ?? "GET",
        headers,
        agent: false,
        lookup,
      },
      (upstream) => {
        if (settled) {
          upstream.on("error", ignoreError);
          upstream.destroy();
          return;
        }
        // This runs on a later network event, outside the callback
        // registration, so anything thrown here would crash the process.
        try {
          const status = upstream.statusCode ?? 502;
          if (status < 200 || status > 599) {
            throw new Error(
              `Remote server returned unsupported status ${status}`,
            );
          }
          const responseHeaders = new Headers();
          for (let index = 0; index < upstream.rawHeaders.length; index += 2) {
            responseHeaders.append(
              upstream.rawHeaders[index],
              upstream.rawHeaders[index + 1],
            );
          }

          if (init.method === "HEAD" || NULL_BODY_STATUSES.has(status)) {
            settled = true;
            detachSignal();
            silenceRequestErrors();
            upstream.on("error", ignoreError);
            upstream.resume();
            resume(
              Effect.succeed(
                new Response(null, { status, headers: responseHeaders }),
              ),
            );
            return;
          }

          activeUpstream = upstream;
          const decoded = decodeBody(upstream, responseHeaders);
          activeBodyStream = decoded.stream;
          cleanupDecodedBody = decoded.cleanup;

          let bodyCleaned = false;
          const onBodyDone = () => {
            if (bodyCleaned) return;
            bodyCleaned = true;
            decoded.stream.off("close", onBodyDone);
            decoded.stream.off("end", onBodyDone);
            detachSignal();
            silenceRequestErrors();
            if (!upstream.destroyed && !upstream.readableEnded) {
              upstream.destroy();
            }
            if (
              upstreamRequest &&
              !upstreamRequest.destroyed &&
              !upstreamRequest.writableEnded
            ) {
              upstreamRequest.destroy();
            }
          };
          decoded.stream.once("close", onBodyDone);
          decoded.stream.once("end", onBodyDone);

          const body = Readable.toWeb(
            decoded.stream,
          ) as ReadableStream<Uint8Array>;
          settled = true;
          resume(
            Effect.succeed(
              new Response(body, {
                status,
                statusText: upstream.statusMessage,
                headers: responseHeaders,
              }),
            ),
          );
        } catch (error) {
          settled = true;
          upstream.on("error", ignoreError);
          upstream.destroy();
          destroyAll();
          resume(Effect.fail(error));
        }
      },
    );
    upstreamRequest.on("error", onRequestError);
    upstreamRequest.end();

    return Effect.sync(() => {
      if (!settled) {
        settled = true;
        destroyAll();
      }
    });
  });

/**
 * Promise adapter for `nodePinnedOutboundTransportEffect`, installed from Node
 * entry points with `setSafeOutboundTransport`.
 */
export const nodePinnedOutboundTransport: SafeOutboundTransport = Object.assign(
  (url: URL, init: RequestInit, addresses: readonly string[]) =>
    runBoundaryEffect(nodePinnedOutboundTransportEffect(url, init, addresses)),
  { effect: nodePinnedOutboundTransportEffect },
);
