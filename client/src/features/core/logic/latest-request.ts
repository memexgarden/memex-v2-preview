import { forwardAbort } from "./forward-abort.js";

/**
 * Keeps only the newest request of one kind, such as repeated session checks.
 * Starting a request cancels the previous one, so an older response cannot
 * overwrite newer state. Requests also stop when the owning Logic cleans up.
 */
export class LatestRequest {
  private cancelCurrent: (() => void) | undefined;

  constructor(
    private readonly ownerSignal: AbortSignal | (() => AbortSignal),
  ) {}

  start(): AbortSignal {
    this.cancel();
    const controller = new AbortController();
    const ownerSignal =
      typeof this.ownerSignal === "function"
        ? this.ownerSignal()
        : this.ownerSignal;
    const unlink = forwardAbort(ownerSignal, controller);
    this.cancelCurrent = () => {
      unlink();
      controller.abort();
    };
    return controller.signal;
  }

  cancel(): void {
    const cancel = this.cancelCurrent;
    this.cancelCurrent = undefined;
    cancel?.();
  }
}
