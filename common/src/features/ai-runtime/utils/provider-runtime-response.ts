import { AiConnectionUnavailableError } from "@app/common/features/core/utils/ai-connection-errors";
import {
  EXECUTION_ALREADY_TERMINAL_CODE,
  PROVIDER_RUNTIME_ANSWER_HEADER,
} from "@app/common/features/core/utils/provider-runtime-protocol";

/** The runtime refused to cancel a run that has already ended. */
export class ExecutionAlreadyTerminalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExecutionAlreadyTerminalError";
  }
}

/** An answer with a failed status. The message holds the body of the answer. */
class ProviderRuntimeResponseError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * A failed cancel command, for logs and error reports. It has no cause and no
 * text of the first error, because that can hold the body of an answer.
 */
export class CancelCommandError extends Error {
  readonly details: { errorName: string; status?: number; code?: string };

  constructor(error: unknown) {
    const cause = error instanceof Error ? error.cause : undefined;
    const details = {
      errorName: error instanceof Error ? error.name : typeof error,
      ...(error instanceof ProviderRuntimeResponseError
        ? { status: error.status }
        : {}),
      // The code of a broken connection, such as ECONNREFUSED.
      ...(cause instanceof Error &&
      "code" in cause &&
      typeof cause.code === "string"
        ? { code: cause.code }
        : {}),
    };
    super(
      `Provider runtime cancel failed (${Object.values(details).join(", ")})`,
    );
    this.name = "CancelCommandError";
    this.details = details;
  }
}

/** Whether something between the client and the runtime wrote this answer. */
export function isProxyFailure(response: Response): boolean {
  return (
    [502, 503, 504].includes(response.status) &&
    !response.headers.has(PROVIDER_RUNTIME_ANSWER_HEADER)
  );
}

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
  const value = parseJson(body);
  if (readCode(value) === EXECUTION_ALREADY_TERMINAL_CODE) {
    return new ExecutionAlreadyTerminalError(message);
  }
  const parsed = parseConnectionUnavailableBody(value);
  return parsed
    ? new AiConnectionUnavailableError(
        parsed.error ?? message,
        parsed.provider,
        parsed.connectionId,
      )
    : new ProviderRuntimeResponseError(message, status);
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    // Not JSON: a plain error body, handled by the caller.
    return null;
  }
}

function readCode(value: unknown): unknown {
  return value && typeof value === "object" && "code" in value
    ? value.code
    : undefined;
}

export function readErrorCode(body: string): unknown {
  return readCode(parseJson(body));
}

function parseConnectionUnavailableBody(
  value: unknown,
): { error?: string; provider: string; connectionId?: string } | null {
  if (
    !value ||
    typeof value !== "object" ||
    readCode(value) !== "connection_unavailable" ||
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
