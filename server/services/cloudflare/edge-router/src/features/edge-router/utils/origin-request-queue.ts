const WIKIMEDIA_MAX_CONCURRENT_REQUESTS = 3;
const DEFAULT_MAX_CONCURRENT_REQUESTS_PER_ORIGIN = 6;

/**
 * Limits the requests that run at the same time and serves the others in order.
 * This package does not depend on Effect, so cancellation uses AbortSignal.
 */
class OriginRequestQueue {
  private activeCount = 0;
  private readonly waiters = new Set<() => void>();

  constructor(private readonly maxConcurrentRequests: number) {}

  async run<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> {
    await this.acquire(signal);
    try {
      return await operation();
    } finally {
      this.release();
    }
  }

  private acquire(signal: AbortSignal): Promise<void> {
    if (this.activeCount < this.maxConcurrentRequests) {
      this.activeCount += 1;
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      const admit = () => {
        this.waiters.delete(admit);
        signal.removeEventListener("abort", leave);
        resolve();
      };
      const leave = () => {
        this.waiters.delete(admit);
        reject(signal.reason);
      };
      this.waiters.add(admit);
      signal.addEventListener("abort", leave, { once: true });
      if (signal.aborted) leave();
    });
  }

  private release(): void {
    const [admitNext] = this.waiters;
    // The place goes directly to the next waiter. A free place would let a
    // request that arrives now take it as well and exceed the limit.
    if (admitNext) {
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
