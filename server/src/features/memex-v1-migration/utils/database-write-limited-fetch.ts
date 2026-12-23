const MEMEX_V1_DATABASE_WRITE_CONCURRENCY = 20;

class ConcurrencyLimiter {
  private activeCount = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly maxConcurrency: number) {}

  async run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.activeCount >= this.maxConcurrency) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    } else {
      this.activeCount += 1;
    }
    try {
      return await operation();
    } finally {
      const next = this.queue.shift();
      if (next) {
        next();
      } else {
        this.activeCount -= 1;
      }
    }
  }
}

export function createDatabaseWriteLimitedFetch(): typeof globalThis.fetch {
  const limiter = new ConcurrencyLimiter(MEMEX_V1_DATABASE_WRITE_CONCURRENCY);
  return async (input, init) => {
    const request = input instanceof Request ? input : null;
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    const url = request?.url ?? input.toString();
    const isPostgrestWrite =
      url.includes("/api/v1/rest/") && method !== "GET" && method !== "HEAD";
    const execute = () => globalThis.fetch(input, init);
    return isPostgrestWrite ? limiter.run(execute) : execute();
  };
}
