import { Effect } from "effect";

const WIKIMEDIA_MAX_CONCURRENT_REQUESTS = 3;
const DEFAULT_MAX_CONCURRENT_REQUESTS_PER_ORIGIN = 6;

/**
 * Limits the requests that run at the same time and serves the others in order.
 *
 * An Effect semaphore would continue the next request inside the one that ends.
 * A Worker refuses I/O there, because each request may use only its own. The
 * promise in `acquire` continues the next request in its own invocation.
 */
class OriginRequestQueue {
  private activeCount = 0;
  private readonly waiters = new Set<() => void>();

  constructor(private readonly maxConcurrentRequests: number) {}

  run<A, E>(operation: Effect.Effect<A, E>): Effect.Effect<A, E> {
    return Effect.uninterruptibleMask((restore) =>
      Effect.andThen(
        restore(this.acquire),
        Effect.ensuring(
          restore(operation),
          Effect.sync(() => this.release()),
        ),
      ),
    );
  }

  private readonly acquire = Effect.callback<void>((resume) => {
    if (this.activeCount < this.maxConcurrentRequests) {
      this.activeCount += 1;
      resume(Effect.void);
      return;
    }

    let admit!: () => void;
    void new Promise<void>((resolve) => {
      admit = resolve;
    }).then(() => resume(Effect.void));
    this.waiters.add(admit);
    return Effect.sync(() => {
      // A request that leaves after it got the place must give it back.
      if (!this.waiters.delete(admit)) this.release();
    });
  });

  private release(): void {
    const [admitNext] = this.waiters;
    // The place goes directly to the next waiter. A free place would let a
    // request that arrives now take it as well and exceed the limit.
    if (admitNext) {
      this.waiters.delete(admitNext);
      admitNext();
      return;
    }
    this.activeCount -= 1;
  }
}

const originQueues = new Map<string, OriginRequestQueue>();

export const getOriginQueue = (origin: string): OriginRequestQueue => {
  const existing = originQueues.get(origin);
  if (existing) {
    return existing;
  }

  const url = new URL(origin);
  const hostname = url.hostname.toLowerCase();
  const maxConcurrentRequests =
    hostname.endsWith("wikipedia.org") ||
    hostname.endsWith("wikimedia.org") ||
    hostname.endsWith("mediawiki.org")
      ? WIKIMEDIA_MAX_CONCURRENT_REQUESTS
      : DEFAULT_MAX_CONCURRENT_REQUESTS_PER_ORIGIN;
  const queue = new OriginRequestQueue(maxConcurrentRequests);
  originQueues.set(origin, queue);
  return queue;
};
