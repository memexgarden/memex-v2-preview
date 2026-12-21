/**
 * Keeps only the newest request of one kind, such as repeated session checks.
 * Starting a request cancels the previous one, so an older response cannot
 * overwrite newer state. Requests also stop when the owning Logic cleans up.
 */
export class LatestRequest {
  private controller: AbortController | undefined;

  constructor(
    private readonly ownerSignal: AbortSignal | (() => AbortSignal),
  ) {}

  start(): AbortSignal {
    this.cancel();
    const controller = new AbortController();
    this.controller = controller;
    const ownerSignal =
      typeof this.ownerSignal === "function"
        ? this.ownerSignal()
        : this.ownerSignal;
    return AbortSignal.any([ownerSignal, controller.signal]);
  }

  cancel(): void {
    this.controller?.abort();
    this.controller = undefined;
  }
}
