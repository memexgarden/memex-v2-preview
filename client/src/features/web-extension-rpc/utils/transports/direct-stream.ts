import { Effect } from "effect";
import { getRpcAbortError, isAbortError } from "../web-extension-rpc";

const done = { done: true, value: undefined } as const;

export function directStream({
  source,
  signal,
  finish,
}: {
  source: AsyncIterable<unknown>;
  signal: AbortSignal;
  finish: () => void;
}): AsyncIterableIterator<unknown> {
  const iterator = source[Symbol.asyncIterator]();
  let closed = false;
  let cancelled = false;
  let consumerReturned = false;
  let pending: Promise<IteratorResult<unknown>> | undefined;
  let returning: Promise<IteratorResult<unknown>> | undefined;

  function end() {
    closed = true;
    signal.removeEventListener("abort", onAbort);
    finish();
  }

  function close(value?: unknown) {
    if (returning) return returning;
    if (closed) return Promise.resolve(done);
    const read = pending;
    end();
    returning = Effect.runPromise(
      Effect.tryPromise({
        try: () => {
          const shutdown = iterator.return?.(value) ?? Promise.resolve(done);
          if (!read) return shutdown;
          // A generator queues return behind next. Release the caller when
          // the interrupted read settles, even if the producer is still busy.
          let detached = false;
          const release = () => {
            detached = true;
            return done;
          };
          return Promise.race([
            shutdown.catch((error) => {
              if (detached && !isAbortError(error, signal))
                globalThis.reportError(error);
              throw error;
            }),
            read.then(release, release),
          ]);
        },
        catch: (error) => error,
      }),
    );
    return returning;
  }

  function onAbort() {
    cancelled = true;
    void close().catch((error) => {
      // An explicit return forwards the shutdown error to the consumer.
      if (!consumerReturned && !isAbortError(error, signal))
        globalThis.reportError(error);
    });
  }

  if (signal.aborted) onAbort();
  else signal.addEventListener("abort", onAbort, { once: true });

  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    next(...args) {
      if (cancelled) return Promise.reject(getRpcAbortError(signal));
      if (closed) return Promise.resolve(done);
      const read = Effect.runPromise(
        Effect.tryPromise({
          try: () => iterator.next(...args),
          catch: (error) => error,
        }),
        { signal },
      ).then(
        (result) => {
          if (pending === read) pending = undefined;
          if (result.done) end();
          return result;
        },
        (error) => {
          if (pending === read) pending = undefined;
          if (signal.aborted) {
            if (!cancelled) return done;
            throw getRpcAbortError(signal);
          }
          end();
          throw error;
        },
      );
      pending = read;
      return read;
    },
    return(value) {
      consumerReturned = true;
      return close(value);
    },
  };
}
