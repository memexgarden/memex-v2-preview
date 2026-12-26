import { Deferred, Effect } from "effect";
import { attempt, untilAborted } from "../../core/utils/attempt";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import type { ChatIndexingServiceInterface } from "./types";

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;

/** Asks the functions server to bring the search index of a chat up to date. */
export class ChatIndexingService implements ChatIndexingServiceInterface {
  private readonly pending = new Set<Deferred.Deferred<void>>();
  private readonly stopController = new AbortController();

  constructor(
    private readonly deps: {
      fetch: typeof fetch;
      apiUrl: string;
      internalServiceToken: string;
      retryDelayMs?: number;
    },
  ) {}

  start(params: { userId: string; threadId: string }): void {
    const finished = Deferred.makeUnsafe<void>();
    this.pending.add(finished);
    void runRuntimeEffect(
      this.requestWithRetries(params).pipe(
        // The answer is already saved, so the execution must not fail.
        Effect.catch((error) =>
          Effect.sync(() =>
            console.error("Chat indexing request failed", {
              threadId: params.threadId,
              error: error instanceof Error ? error.message : String(error),
            }),
          ),
        ),
        Effect.ensuring(
          Effect.suspend(() => {
            this.pending.delete(finished);
            return Deferred.succeed(finished, undefined);
          }),
        ),
      ),
    );
  }

  settled(): Effect.Effect<void> {
    return Effect.suspend(() => {
      this.stopController.abort();
      return Effect.forEach(Array.from(this.pending), Deferred.await, {
        concurrency: "unbounded",
        discard: true,
      });
    });
  }

  private requestWithRetries(params: {
    userId: string;
    threadId: string;
  }): Effect.Effect<void, unknown> {
    const { retryDelayMs = 500 } = this.deps;
    const send = (tries: number): Effect.Effect<void, unknown> =>
      this.request(params).pipe(
        Effect.catch((error) =>
          tries >= MAX_ATTEMPTS
            ? Effect.fail(error)
            : untilAborted(
                this.stopController.signal,
                Effect.sleep(retryDelayMs * 2 ** (tries - 1)),
              ).pipe(
                // A stop gives up, and the log names the failure of the request.
                Effect.mapError(() => error),
                Effect.andThen(send(tries + 1)),
              ),
        ),
      );
    return send(1);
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
      // The status already says whether the server accepted the request, so a
      // body that breaks must not repeat it.
      yield* attempt(() => response.body?.cancel()).pipe(Effect.ignore);
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(`Chat indexing returned HTTP ${response.status}`),
        );
      }
    });
  }
}
