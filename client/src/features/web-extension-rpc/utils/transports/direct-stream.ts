import { Effect } from "effect";
import { getRpcAbortError, isAbortError } from "../web-extension-rpc";

const done = { done: true, value: undefined } as const;

export function directStream({
  source,
  signal,
  finish,
  complete,
}: {
  source: AsyncIterable<unknown>;
  signal: AbortSignal;
  finish: () => void;
  complete: () => void;
}): AsyncIterableIterator<unknown> {
  const iterator = source[Symbol.asyncIterator]();
  const waiting = new AbortController();
  let closed = false;
  let cancelled = false;
  let consumerReturned = false;
  let pending: Promise<IteratorResult<unknown>> | undefined;
  let returning: Promise<IteratorResult<unknown>> | undefined;

  function end(release: () => void) {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", onAbort);
    release();
  }

  function close(value?: unknown) {
    if (returning) return returning;
    if (closed) return Promise.resolve(done);
    const read = pending;
    end(finish);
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
    // Deliver cancellation to the producer first. Let it finish or reject in
    // this turn, then release the reader even if return is queued behind next.
    const interrupt = setTimeout(() => waiting.abort(), 0);
    void close()
      .finally(() => {
        clearTimeout(interrupt);
        waiting.abort();
      })
      .catch((error) => {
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
        { signal: waiting.signal },
      ).then(
        (result) => {
          if (pending === read) pending = undefined;
          if (result.done) end(complete);
          else if (cancelled) throw getRpcAbortError(signal);
          else if (closed) return done;
          return result;
        },
        (error) => {
          if (pending === read) pending = undefined;
          if (waiting.signal.aborted) {
            if (!cancelled) return done;
            throw getRpcAbortError(signal);
          }
          end(finish);
          throw error;
        },
      );
      pending = read;
      return read;
    },
    return(value) {
      consumerReturned = true;
      waiting.abort();
      return close(value);
    },
  };
}
