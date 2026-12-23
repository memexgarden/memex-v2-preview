import { Effect, Fiber, Semaphore } from "effect";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { ContentEmbeddingConcurrency } from "../types";

const DEFAULT_CONTENT_EMBEDDING_CONCURRENCY = 5;
const LIMITER_SYMBOL = Symbol.for("memex.contentEmbeddingConcurrencyLimiter");

type GlobalWithLimiter = typeof globalThis & {
  [LIMITER_SYMBOL]?: {
    maxConcurrency: number;
    limiter: ContentEmbeddingConcurrencyLimiter;
  };
};

export function parseContentEmbeddingConcurrency(
  value: string,
): ContentEmbeddingConcurrency {
  const raw = value.trim();
  if (!raw) {
    return DEFAULT_CONTENT_EMBEDDING_CONCURRENCY;
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    // Keep the error at the start of embedding work.
    return { invalidValue: raw };
  }
  return parsed;
}

export function getContentEmbeddingConcurrency(
  config: ContentEmbeddingConcurrency,
): number {
  if (typeof config !== "number") {
    throw new Error(
      `CONTENT_EMBEDDING_CONCURRENCY must be a positive integer, got "${config.invalidValue}"`,
    );
  }
  return config;
}

/**
 * Process-wide FIFO semaphore bounding concurrent embedding work across all
 * indexing calls and startup resume in this process.
 */
export class ContentEmbeddingConcurrencyLimiter {
  private readonly semaphore: Semaphore.Semaphore;

  constructor(public readonly maxConcurrency: number) {
    if (!Number.isSafeInteger(maxConcurrency) || maxConcurrency < 1) {
      throw new Error(
        "ContentEmbeddingConcurrencyLimiter maxConcurrency must be a positive integer",
      );
    }
    this.semaphore = Semaphore.makeUnsafe(maxConcurrency);
  }

  withPermit<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> {
    return this.semaphore.withPermit(effect);
  }

  /**
   * Runs a Promise operation under one FIFO semaphore permit. Caller
   * interruption removes a queued waiter immediately, aborts the signal passed
   * to an active operation, and keeps the permit until the Promise settles so
   * uncancellable producers cannot exceed maxConcurrency.
   */
  runEffect<T>(
    operation: (signal: AbortSignal) => Promise<T>,
  ): Effect.Effect<T, unknown> {
    const semaphore = this.semaphore;
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const controller = new AbortController();
        // Start immediately so FIFO registration happens before returning to the
        // caller, and keep permit acquisition interruptible while holding the
        // permit uninterruptibly until the underlying Promise settles.
        const ownerFiber = yield* Effect.forkDetach(
          semaphore.withPermit(
            Effect.uninterruptible(
              Effect.suspend(() => {
                if (controller.signal.aborted) {
                  return Effect.interrupt;
                }
                return Effect.tryPromise({
                  try: () => operation(controller.signal),
                  catch: (error) => error,
                });
              }),
            ),
          ),
          { startImmediately: true, uninterruptible: false },
        );

        return yield* restore(Fiber.join(ownerFiber)).pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              controller.abort();
            }).pipe(
              Effect.andThen(
                Effect.forkDetach(Fiber.interrupt(ownerFiber), {
                  startImmediately: true,
                }),
              ),
            ),
          ),
        );
      }),
    );
  }

  run<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    options?: { signal?: AbortSignal },
  ): Promise<T> {
    if (options?.signal?.aborted) {
      return runBoundaryEffect(Effect.interrupt, { signal: options.signal });
    }
    return runBoundaryEffect(
      this.runEffect(operation),
      options?.signal ? { signal: options.signal } : undefined,
    );
  }
}

export function getContentEmbeddingConcurrencyLimiter(
  config: ContentEmbeddingConcurrency,
): ContentEmbeddingConcurrencyLimiter {
  const maxConcurrency = getContentEmbeddingConcurrency(config);
  const holder = globalThis as GlobalWithLimiter;
  const existing = holder[LIMITER_SYMBOL];
  if (existing && existing.maxConcurrency === maxConcurrency) {
    return existing.limiter;
  }
  const limiter = new ContentEmbeddingConcurrencyLimiter(maxConcurrency);
  holder[LIMITER_SYMBOL] = { maxConcurrency, limiter };
  return limiter;
}
