import { Effect, Semaphore } from "effect";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type { PageInteractionsEvent } from "./types";
import type { PageInteractionsBackgroundDeps } from "../utils/operation-context";
import {
  SAVE_OUTBOX_ALARM_NAME,
  SAVE_OUTBOX_RETRY_INTERVAL_MINUTES,
  SAVE_OUTBOX_RETRY_INTERVAL_MS,
  replayQueuedSaveRequestsAndReport,
  type ReplayedAccount,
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
  private replayTurn = Semaphore.makeUnsafe(1);
  private openReplayRequests = 0;
  private replayed: ReplayedAccount = {};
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

  /**
   * One request runs at a time. A request during a replay ends with it when the
   * account is the same. After a change of the account it starts its own replay.
   */
  replayQueuedSaveRequests = async (events: EmitEvents): Promise<void> => {
    const { signal } = this;
    await Effect.runPromiseExit(this.replayInTurn(events, signal), { signal });
  };

  private replayInTurn(events: EmitEvents, signal: AbortSignal) {
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        this.openReplayRequests += 1;
      }),
      () =>
        this.replayTurn.withPermit(
          Effect.suspend(() =>
            replayQueuedSaveRequestsAndReport(
              { deps: this.deps, events },
              signal,
              this.replayed,
            ),
          ),
        ),
      () =>
        Effect.sync(() => {
          this.openReplayRequests -= 1;
          // A request after the last open one reads the waiting saves again.
          if (this.openReplayRequests === 0) this.replayed = {};
        }),
    );
  }
}
