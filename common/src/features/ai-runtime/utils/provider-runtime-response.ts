import { AiConnectionUnavailableError } from "@app/common/features/core/utils/ai-connection-errors";

export async function assertOk(response: Response): Promise<void> {
  if (response.ok) return;
  throw createRuntimeError(
    response.status,
    await response.text().catch(() => ""),
  );
}

export function createRuntimeError(status: number, body: string): Error {
  const message = `Provider runtime returned ${status}${
    body.trim() ? `: ${body.trim()}` : ""
  }`;
  const parsed = parseConnectionUnavailableBody(body);
  return parsed
    ? new AiConnectionUnavailableError(
        parsed.error ?? message,
        parsed.provider,
        parsed.connectionId,
      )
    : new Error(message);
}

function parseConnectionUnavailableBody(
  body: string,
): { error?: string; provider: string; connectionId?: string } | null {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    // Not JSON: a plain error body, handled by the caller.
    return null;
  }
  if (
    !value ||
    typeof value !== "object" ||
    !("code" in value) ||
    value.code !== "connection_unavailable" ||
    !("provider" in value) ||
    typeof value.provider !== "string"
  ) {
    return null;
  }
  return {
    provider: value.provider,
    error:
      "error" in value && typeof value.error === "string"
        ? value.error
        : undefined,
    connectionId:
      "connectionId" in value && typeof value.connectionId === "string"
        ? value.connectionId
        : undefined,
  };
}

/**
 * Reads one JSON value from each line. `onEnd` runs when the reader finishes,
 * fails or leaves, before the connection closes.
 */
export function readNdjsonStream<T>(
  response: Response,
  hooks: { onValue?: (value: T) => void; onEnd?: () => void } = {},
): AsyncIterableIterator<T> {
  const reader = response.body?.getReader();
  let left = false;
  let ended = false;
  const parse = (line: string): T => {
    const value = JSON.parse(line) as T;
    hooks.onValue?.(value);
    return value;
  };
  const values = (async function* (): AsyncGenerator<T, void, void> {
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      if (!reader) return;
      while (true) {
        const { done, value } = await reader.read();
        if (left) return;
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed) yield parse(trimmed);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) yield parse(buffer.trim());
    } finally {
      ended = true;
      hooks.onEnd?.();
      try {
        await reader?.cancel();
      } finally {
        reader?.releaseLock();
      }
    }
  })();
  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    next: () => values.next(),
    async return() {
      if (!ended) {
        left = true;
        hooks.onEnd?.();
        // A generator holds its return back until its pending read ends.
        await reader?.cancel();
      }
      return values.return();
    },
  };
}
