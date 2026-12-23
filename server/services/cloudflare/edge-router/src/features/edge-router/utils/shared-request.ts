/**
 * One request for all clients that ask for the same thing. It stops at its
 * deadline or when the last client leaves. A client that leaves earlier does
 * not stop it for the others.
 */
export class SharedRequest<T> {
  readonly result: Promise<T>;
  private clientCount = 0;
  private stop!: () => void;

  constructor(params: {
    timeoutMs: number;
    run: (signal: AbortSignal) => Promise<T>;
  }) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timeout = setTimeout(abort, params.timeoutMs);
    // A Worker throws when one request aborts the fetch of another. This promise
    // runs the abort in the request that started the fetch.
    void new Promise<void>((resolve) => {
      this.stop = resolve;
    }).then(abort);
    this.result = params
      .run(controller.signal)
      .finally(() => clearTimeout(timeout));
  }

  /** Rejects with the abort reason when the client leaves first. */
  join(signal: AbortSignal): Promise<T> {
    this.clientCount += 1;
    return new Promise<T>((resolve, reject) => {
      const leave = () => {
        this.clientCount -= 1;
        if (this.clientCount === 0) this.stop();
        reject(signal.reason);
      };
      signal.addEventListener("abort", leave, { once: true });
      this.result
        .then(resolve, reject)
        .finally(() => signal.removeEventListener("abort", leave));
      if (signal.aborted) leave();
    });
  }

  get isAbandoned(): boolean {
    return this.clientCount === 0;
  }
}
