import { Deferred, Effect } from "effect";
import { attempt, untilAborted } from "../../core/utils/attempt";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import type { AutoTaggingRetryServiceInterface } from "./types";

// The functions server selects the failed items before it answers.
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_ATTEMPTS = 3;

/**
 * Asks the functions server to repeat the auto-tagging of a user that failed
 * for want of a connection.
 */
export class AutoTaggingRetryService implements AutoTaggingRetryServiceInterface {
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

  start(connection: { id: string; userId: string }): void {
    const finished = Deferred.makeUnsafe<void>();
    this.pending.add(finished);
    void runRuntimeEffect(
      this.requestWithRetries(connection.userId).pipe(
        // The connection is already saved, so the login must not fail.
        Effect.catch((error) =>
          Effect.sync(() =>
            console.error("Auto-tagging retry after a connection failed", {
              connectionId: connection.id,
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

  hasActiveWork(): boolean {
    return this.pending.size > 0;
  }

  stop(): void {
    this.stopController.abort();
  }

  settled(): Effect.Effect<void> {
    return Effect.suspend(() =>
      Effect.forEach(Array.from(this.pending), Deferred.await, {
        concurrency: "unbounded",
        discard: true,
      }),
    );
  }

  private requestWithRetries(userId: string): Effect.Effect<void, unknown> {
    const { retryDelayMs = 500 } = this.deps;
    const send = (tries: number): Effect.Effect<void, unknown> =>
      this.request(userId).pipe(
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

  private request(userId: string): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const response = yield* attempt(() =>
        this.deps.fetch(
          `${this.deps.apiUrl}/api/v1/functions/retry-connection-failed-auto-tagging`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-provider-runtime-token": this.deps.internalServiceToken,
              "x-memex-user-id": userId,
            },
            body: "{}",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          },
        ),
      );
      // The status already says whether the server accepted the request, so a
      // body that breaks must not repeat it.
      yield* attempt(() => response.body?.cancel()).pipe(Effect.ignore);
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(`Auto-tagging retry returned HTTP ${response.status}`),
        );
      }
    });
  }
}
