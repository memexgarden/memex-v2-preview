import type { ActiveExecution } from "./provider-output";

const STOP_GRACE_PERIOD_MS = 5_000;

/** Sends a Stop to a provider once, and ends a process that does not follow. */
export class ProviderStops {
  private readonly sent = new Map<
    ActiveExecution,
    { clearTimer?: () => void }
  >();

  send(active: ActiveExecution, immediateCancel: boolean): void {
    let stop = this.sent.get(active);
    if (!stop) {
      try {
        const command = active.protocol.encodeCancel(active.execution);
        if (command) active.process.write(command);
      } catch {
        // A provider that takes no messages can still run.
        immediateCancel = true;
      }
      let clearTimer: (() => void) | undefined;
      if (!immediateCancel) {
        const timer = setTimeout(
          () => active.process.cancel(),
          STOP_GRACE_PERIOD_MS,
        );
        timer.unref();
        clearTimer = () => clearTimeout(timer);
      }
      stop = { clearTimer };
      this.sent.set(active, stop);
    }
    if (immediateCancel) {
      stop.clearTimer?.();
      stop.clearTimer = undefined;
      active.process.cancel();
    }
  }

  /** The process ended, so nothing is left to stop. */
  end(active: ActiveExecution): void {
    this.sent.get(active)?.clearTimer?.();
    this.sent.delete(active);
  }
}
