import { Effect } from "effect";
import { RequestCancelledError, unwrapExit } from "../utils/boundary-effect";
import type { FunctionHandlerOptions } from "./function-handler-options";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export type FunctionHandlerReturn<Output = unknown> =
  | Output
  | Response
  | Promise<Output | Response>
  | Effect.Effect<Output | Response, unknown>;

/**
 * Runs a backend Effect for a cloud function handler, aborting on caller
 * disconnect and mapping that cancellation to HTTP 499.
 */
export async function runHandlerEffect<A, E>(
  work: Effect.Effect<A, E>,
  request?: Pick<Request, "signal">,
): Promise<A> {
  const signal = request?.signal;
  if (signal?.aborted) {
    throw new RequestCancelledError();
  }
  const exit = await Effect.runPromiseExit(
    work,
    signal ? { signal } : undefined,
  );
  return unwrapExit(exit, signal);
}

/**
 * Reads cancel on caller disconnect; accepted mutations run under an
 * independent owner so writes finish even if the caller disconnects (Rule W).
 */
export function shouldCancelHandlerOnDisconnect(
  request: Pick<Request, "method">,
  options?: Pick<FunctionHandlerOptions, "demoAccess" | "cancelOnDisconnect">,
): boolean {
  if (options?.cancelOnDisconnect !== undefined) {
    return options.cancelOnDisconnect;
  }
  return (
    READ_METHODS.has(request.method.toUpperCase()) ||
    options?.demoAccess === "read"
  );
}

/**
 * Cancels a streaming Response body immediately when the caller disconnects,
 * even if the stream is already locked or has not yet reached the socket writer.
 */
export function bindResponseStreamToSignal(
  response: Response,
  signal: AbortSignal,
): Response {
  const sourceBody = response.body;
  if (!sourceBody) {
    return response;
  }
  if (signal.aborted) {
    void sourceBody.cancel(signal.reason).catch(() => undefined);
    throw new RequestCancelledError();
  }

  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let closed = false;
  let onAbort: (() => void) | null = null;

  const detachAbort = () => {
    if (onAbort) {
      signal.removeEventListener("abort", onAbort);
      onAbort = null;
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      reader = sourceBody.getReader();
      onAbort = () => {
        if (closed) return;
        closed = true;
        detachAbort();
        const activeReader = reader;
        reader = null;
        if (activeReader) {
          void activeReader.cancel(signal.reason).catch(() => undefined);
        }
        try {
          controller.close();
        } catch {
          // The stream was already closed or errored by a concurrent read.
        }
      };
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) {
        onAbort();
      }
    },
    async pull(controller) {
      if (closed || !reader) {
        return;
      }
      try {
        const { done, value } = await reader.read();
        if (closed) {
          return;
        }
        if (done) {
          closed = true;
          detachAbort();
          reader = null;
          controller.close();
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        if (closed || signal.aborted) {
          closed = true;
          detachAbort();
          reader = null;
          return;
        }
        closed = true;
        detachAbort();
        reader = null;
        controller.error(error);
      }
    },
    async cancel(reason) {
      closed = true;
      detachAbort();
      const activeReader = reader;
      reader = null;
      if (activeReader) {
        await activeReader.cancel(reason).catch(() => undefined);
      }
    },
  });

  return new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/**
 * Shared typed Effect boundary for hosted and self-hosted cloud function
 * handlers (both unary and streaming, Effect-returning and Promise-returning).
 */
export async function runFunctionHandler<
  Input,
  Deps extends { request?: Pick<Request, "method" | "signal"> },
  Output,
>(params: {
  handler: (input: Input, deps: Deps) => FunctionHandlerReturn<Output>;
  input: Input;
  deps: Deps;
  options?: Pick<FunctionHandlerOptions, "demoAccess" | "cancelOnDisconnect">;
}): Promise<Output | Response> {
  const request = params.deps.request;
  if (request?.signal.aborted) {
    throw new RequestCancelledError();
  }

  const work = Effect.suspend(() => {
    try {
      const output = params.handler(params.input, params.deps);
      if (Effect.isEffect(output)) {
        return output as Effect.Effect<Output | Response, unknown>;
      }
      return Effect.tryPromise({
        try: () => Promise.resolve(output),
        catch: (error) => error,
      });
    } catch (error) {
      return Effect.fail(error);
    }
  });

  const cancelOnDisconnect = request
    ? shouldCancelHandlerOnDisconnect(request, params.options)
    : false;
  if (!cancelOnDisconnect) {
    return runHandlerEffect(work);
  }

  const result = await runHandlerEffect(work, request);
  if (result instanceof Response && request) {
    return bindResponseStreamToSignal(result, request.signal);
  }
  return result;
}
