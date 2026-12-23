import { Effect } from "effect";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type { PageInteractionsEvent } from "./types";
import type { PageInteractionsBackgroundDeps } from "../utils/operation-context";
import {
  SAVE_OUTBOX_ALARM_NAME,
  SAVE_OUTBOX_RETRY_INTERVAL_MINUTES,
  SAVE_OUTBOX_RETRY_INTERVAL_MS,
  replayQueuedSaveRequestsAndReport,
} from "../utils/save-outbox";

type EmitEvents = { emitDetached(event: PageInteractionsEvent): void };

/**
 * The retry schedule of the save outbox: a repeating alarm, or an interval
 * when the browser has no alarms, and the one replay that runs at a time.
 */
export class SaveOutboxRetryPlugin extends LogicPlugin<
  PageInteractionsBackgroundDeps,
  Record<string, never>
> {
  private saveOutboxReplayPromise: Promise<void> | null = null;
  private saveOutboxIntervalId: ReturnType<typeof setInterval> | null = null;
  private stopSaveOutboxAlarm: (() => void) | undefined;

  constructor(deps: PageInteractionsBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  protected async onCleanup(): Promise<void> {
    this.stopRetry();
  }

  stopRetry(): void {
    if (this.saveOutboxIntervalId != null) {
      clearInterval(this.saveOutboxIntervalId);
      this.saveOutboxIntervalId = null;
    }

    this.stopSaveOutboxAlarm?.();
    this.stopSaveOutboxAlarm = undefined;
  }

  setupSaveOutboxRetry(events: EmitEvents): void {
    if (this.stopSaveOutboxAlarm || this.saveOutboxIntervalId != null) {
      return;
    }

    this.stopSaveOutboxAlarm = this.deps.browser.onRepeatingAlarm((name) => {
      if (name !== SAVE_OUTBOX_ALARM_NAME) {
        return;
      }

      void this.replayQueuedSaveRequests(events);
    });
    if (this.stopSaveOutboxAlarm) {
      this.deps.browser.createRepeatingAlarm(
        SAVE_OUTBOX_ALARM_NAME,
        SAVE_OUTBOX_RETRY_INTERVAL_MINUTES,
      );
      return;
    }

    this.saveOutboxIntervalId = setInterval(() => {
      void this.replayQueuedSaveRequests(events);
    }, SAVE_OUTBOX_RETRY_INTERVAL_MS);
  }

  replayQueuedSaveRequests = (events: EmitEvents): Promise<void> => {
    this.saveOutboxReplayPromise ??= this.runReplay(events);
    return this.saveOutboxReplayPromise;
  };

  private async runReplay(events: EmitEvents): Promise<void> {
    const signal = this.signal;
    try {
      await Effect.runPromiseExit(
        replayQueuedSaveRequestsAndReport({ deps: this.deps, events }, signal),
        { signal },
      );
    } finally {
      this.saveOutboxReplayPromise = null;
    }
  }
}
