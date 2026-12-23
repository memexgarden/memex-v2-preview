// Project-owned iOS 16.4 cancellation support; upstream candidate.
/**
 * Keeps only the newest request of one kind, such as repeated searches.
 * Starting a request cancels the previous one, so an older response cannot
 * overwrite newer state. Requests also stop when the owning Logic cleans up.
 */
export class LatestRequest {
  private controller: AbortController | undefined;

  constructor(
    private readonly ownerSignal: AbortSignal | (() => AbortSignal),
  ) {}

  /** Cancel the previous request and return the signal for a new one. */
  start(): AbortSignal {
    this.cancel();
    const controller = new AbortController();
    this.controller = controller;
    const ownerSignal =
      typeof this.ownerSignal === "function"
        ? this.ownerSignal()
        : this.ownerSignal;
    if (ownerSignal.aborted) {
      controller.abort();
    } else {
      ownerSignal.addEventListener("abort", () => controller.abort(), {
        once: true,
        signal: controller.signal,
      });
    }
    return controller.signal;
  }

  cancel(): void {
    this.controller?.abort();
    this.controller = undefined;
  }
}
