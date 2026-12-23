import { Effect, Stream } from "effect";

export function responseStream<A>({
  body,
  signal,
  parse,
  report,
}: {
  body: ReadableStream<Uint8Array>;
  signal?: AbortSignal;
  parse: (reader: ReadableStreamDefaultReader<Uint8Array>) => AsyncGenerator<A>;
  report: (error: unknown) => void;
}): AsyncIterable<A> {
  let unopened = true;
  const source = Stream.unwrap(
    Effect.acquireRelease(
      Effect.sync(() => {
        unopened = false;
        return body.getReader();
      }),
      (reader) =>
        Effect.sync(() => {
          // A driver can keep its cancel promise pending after the read has stopped.
          const closed = reader.closed;
          void reader.cancel().catch((error) =>
            closed.then(
              () => report(error),
              () => undefined,
            ),
          );
          reader.releaseLock();
        }),
    ).pipe(
      Effect.map((reader) =>
        Stream.fromAsyncIterable(parse(reader), (error) => error),
      ),
    ),
  );
  const iterator = Stream.toAsyncIterable(source)[Symbol.asyncIterator]();
  const close = () => {
    signal?.removeEventListener("abort", stop);
    if (unopened) {
      unopened = false;
      void body.cancel().catch(report);
    }
    return iterator.return!();
  };
  function stop() {
    void close().catch(report);
  }
  const consumer: AsyncIterator<A> = {
    async next() {
      signal?.throwIfAborted();
      try {
        const result = await iterator.next();
        signal?.throwIfAborted();
        if (result.done) signal?.removeEventListener("abort", stop);
        return result;
      } catch (error) {
        signal?.removeEventListener("abort", stop);
        signal?.throwIfAborted();
        throw error;
      }
    },
    return: close,
  };
  if (signal?.aborted) stop();
  else signal?.addEventListener("abort", stop, { once: true });
  return { [Symbol.asyncIterator]: () => consumer };
}

/** Reads the text of a stream with one JSON object on each line. */
export async function* readTextStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as {
          content?: string;
          done?: boolean;
          error?: string;
        };
        if (parsed.error) {
          throw new Error(parsed.error);
        }
        if (parsed.done) {
          return;
        }
        if (typeof parsed.content === "string") {
          yield parsed.content;
        }
      } catch (e) {
        if (e instanceof Error && e.message !== trimmed) {
          throw e;
        }
      }
    }
  }
  const finalLine = (buffer + decoder.decode()).trim();
  if (finalLine) {
    const parsed = JSON.parse(finalLine) as {
      content?: string;
      done?: boolean;
      error?: string;
    };
    if (parsed.error) {
      throw new Error(parsed.error);
    }
    if (typeof parsed.content === "string") {
      yield parsed.content;
    }
  }
}

/**
 * Reads the events of a stream with one JSON object on each line. A transient
 * error after the complete event ends the stream without an error.
 */
export async function* readJsonStream<ChunkType>(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  isTransientLocalFunctionError: (error: unknown) => boolean,
): AsyncGenerator<ChunkType> {
  const decoder = new TextDecoder();
  let buffer = "";
  let sawTerminalCompleteEvent = false;

  while (true) {
    let nextChunk: ReadableStreamReadResult<Uint8Array>;
    try {
      nextChunk = await reader.read();
    } catch (error) {
      if (sawTerminalCompleteEvent && isTransientLocalFunctionError(error)) {
        return;
      }
      throw error;
    }
    const { done, value } = nextChunk;
    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }

      const parsed = JSON.parse(trimmed) as {
        done?: boolean;
        error?: string;
        type?: string;
      };

      if (parsed.done) {
        return;
      }
      if (typeof parsed.error === "string" && typeof parsed.type !== "string") {
        if (
          sawTerminalCompleteEvent &&
          isTransientLocalFunctionError({
            message: parsed.error,
          })
        ) {
          return;
        }
        throw new Error(parsed.error);
      }
      if (parsed.type === "complete") {
        sawTerminalCompleteEvent = true;
      }

      yield parsed as ChunkType;
    }
  }

  const trailing = buffer.trim();
  if (!trailing) {
    return;
  }

  const parsed = JSON.parse(trailing) as {
    done?: boolean;
    error?: string;
    type?: string;
  };
  if (parsed.done) {
    return;
  }
  if (typeof parsed.error === "string" && typeof parsed.type !== "string") {
    if (
      sawTerminalCompleteEvent &&
      isTransientLocalFunctionError({
        message: parsed.error,
      })
    ) {
      return;
    }
    throw new Error(parsed.error);
  }
  if (parsed.type === "complete") {
    sawTerminalCompleteEvent = true;
  }

  yield parsed as ChunkType;
}
