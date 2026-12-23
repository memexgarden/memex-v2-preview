/** Reads the text of a stream with one JSON object on each line. */
export async function* readTextStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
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
  } finally {
    reader.releaseLock();
  }
}

/**
 * Reads the events of a stream with one JSON object on each line. A transient
 * error after the complete event ends the stream without an error.
 */
export async function* readJsonStream<ChunkType>(
  body: ReadableStream<Uint8Array>,
  isTransientLocalFunctionError: (error: unknown) => boolean,
): AsyncGenerator<ChunkType> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let sawTerminalCompleteEvent = false;

  try {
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
        if (
          typeof parsed.error === "string" &&
          typeof parsed.type !== "string"
        ) {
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
  } finally {
    reader.releaseLock();
  }
}
