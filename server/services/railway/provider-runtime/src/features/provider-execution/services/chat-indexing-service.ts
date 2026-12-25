import { Effect, Schedule } from "effect";
import { attempt } from "../../core/utils/attempt";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import type { ChatIndexingServiceInterface } from "./types";

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;

/** Asks the functions server to bring the search index of a chat up to date. */
export class ChatIndexingService implements ChatIndexingServiceInterface {
  private readonly pending = new Set<Promise<void>>();

  constructor(
    private readonly deps: {
      fetch: typeof fetch;
      apiUrl: string;
      internalServiceToken: string;
      retryDelayMs?: number;
    },
  ) {}

  start(params: { userId: string; threadId: string }): void {
    const request = runRuntimeEffect(
      this.request(params).pipe(
        Effect.retry({
          times: MAX_ATTEMPTS - 1,
          schedule: Schedule.exponential(this.deps.retryDelayMs ?? 500),
        }),
        // The answer is already saved, so the execution must not fail.
        Effect.catch((error) =>
          Effect.sync(() =>
            console.error("Chat indexing request failed", {
              threadId: params.threadId,
              error: error instanceof Error ? error.message : String(error),
            }),
          ),
        ),
      ),
    );
    this.pending.add(request);
    void request.finally(() => this.pending.delete(request));
  }

  async settled(): Promise<void> {
    await Promise.all(this.pending);
  }

  private request(params: {
    userId: string;
    threadId: string;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const response = yield* attempt(() =>
        this.deps.fetch(
          `${this.deps.apiUrl}/api/v1/functions/index-chat-thread`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-provider-runtime-token": this.deps.internalServiceToken,
              "x-memex-user-id": params.userId,
            },
            body: JSON.stringify({ threadId: params.threadId }),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          },
        ),
      );
      yield* attempt(() => response.body?.cancel());
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(`Chat indexing returned HTTP ${response.status}`),
        );
      }
    });
  }
}
