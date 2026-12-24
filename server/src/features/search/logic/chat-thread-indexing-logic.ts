import { Effect, Schedule } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { BackendLogicProps } from "~/features/core/logic/types";
import type { IndexContentResult } from "../indexing/shared/types";

const RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1000;
const RECOVERY_CONCURRENCY = 2;
const MAX_ATTEMPTS = 3;
// A chat that still changes after this many runs has a newer call of its own.
const MAX_CATCH_UP_RUNS = 5;

const ownershipKey = (threadId: string) => `chat-thread-indexing:${threadId}`;

interface ChatThreadIndexingLogicDeps extends BackendLogicProps<
  "chatThreadIndexing",
  "backendSentry" | "logger" | "workOwnership"
> {
  indexThread: (threadId: string) => Promise<IndexContentResult>;
  onIndexed: (threadId: string) => Promise<void>;
  onFailed: (threadId: string, message: string) => Promise<void>;
  retryDelayMs?: number;
}

function getMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    return String(error.message);
  }
  return String(error);
}

export class ChatThreadIndexingLogic extends Logic<
  ChatThreadIndexingLogicDeps,
  Record<string, never>
> {
  constructor(deps: ChatThreadIndexingLogicDeps) {
    super({ deps, initialState: {} });
  }

  /** Brings the search index of one chat up to date. A failure is reported. */
  index(threadId: string): Effect.Effect<void, unknown> {
    return this.deps.services.workOwnership
      .hold(ownershipKey(threadId), this.indexUntilCurrent(threadId))
      .pipe(Effect.tapError((error) => this.reportFailure(threadId, error)));
  }

  /**
   * Indexes the chats that changed in the last day, because a stopped process
   * leaves no record of the runs that it lost. A chat whose index is already
   * complete costs only reads.
   */
  resumeInterrupted(
    submit: (threadId: string) => Effect.Effect<void, unknown>,
  ): Effect.Effect<{ resumed: number; failed: number }, unknown> {
    const { storage, services } = this.deps;
    return Effect.gen(function* () {
      const threadIds =
        yield* storage.chatThreadIndexing.listThreadIdsChangedSince(
          new Date(Date.now() - RECOVERY_WINDOW_MS).toISOString(),
        );
      let resumed = 0;
      let failed = 0;
      yield* Effect.forEach(
        threadIds,
        (threadId) =>
          services.workOwnership
            .runIfFree(ownershipKey(threadId), submit(threadId))
            .pipe(
              Effect.map(({ acquired }) => {
                if (acquired) resumed += 1;
              }),
              Effect.catch((error) =>
                Effect.sync(() => {
                  failed += 1;
                  services.logger.error("Chat indexing was not resumed", {
                    threadId,
                    error,
                  });
                }),
              ),
            ),
        { concurrency: RECOVERY_CONCURRENCY, discard: true },
      );
      return { resumed, failed };
    });
  }

  /**
   * Another process can index an older copy of the same chat at the same time
   * and then remove newer passages. The run that ends last sees the change and
   * repairs the index.
   */
  private indexUntilCurrent(threadId: string): Effect.Effect<void, unknown> {
    const { storage, indexThread, onIndexed } = this.deps;
    const retryDelayMs = this.deps.retryDelayMs ?? 1_000;
    const indexOnce = Effect.tryPromise({
      try: async () => {
        const result = await indexThread(threadId);
        const issue = result.embeddingIssue;
        const embeddingFailed =
          issue?.status === "failed" || issue?.status === "partial";
        if (!result.success || embeddingFailed) {
          throw new Error(
            issue?.message ?? result.message ?? "Chat indexing failed",
          );
        }
      },
      catch: (error) => error,
    }).pipe(
      Effect.retry({
        times: MAX_ATTEMPTS - 1,
        schedule: Schedule.exponential(retryDelayMs),
      }),
    );

    return Effect.gen(function* () {
      let changedAt =
        yield* storage.chatThreadIndexing.getThreadChangedAt(threadId);
      for (let run = 0; changedAt && run < MAX_CATCH_UP_RUNS; run += 1) {
        yield* indexOnce;
        const latest =
          yield* storage.chatThreadIndexing.getThreadChangedAt(threadId);
        if (latest === changedAt) {
          yield* Effect.tryPromise({
            try: () => onIndexed(threadId),
            catch: (error) => error,
          });
          return;
        }
        changedAt = latest;
      }
    });
  }

  private reportFailure(
    threadId: string,
    error: unknown,
  ): Effect.Effect<void, unknown> {
    const { services, onFailed } = this.deps;
    return Effect.gen(function* () {
      services.logger.error("Chat indexing failed", { threadId, error });
      services.backendSentry.captureException(error, {
        context: "search.chat-thread-indexing",
        extras: { threadId },
      });
      yield* Effect.tryPromise({
        try: () => onFailed(threadId, getMessage(error)),
        catch: (failure) => failure,
      });
    });
  }
}
