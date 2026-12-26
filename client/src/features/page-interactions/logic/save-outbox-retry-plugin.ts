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

// A request that the lost connection broke needs a moment to free its save.
const RECONNECT_DELAY_MS = 1000;
// An unstable connection can come back many times in a minute.
const RECONNECT_MIN_GAP_MS = 10_000;

/**
 * The retry schedule of the save outbox, and the one replay that runs at a
 * time. The extension has a repeating alarm. A page has an interval, and also
 * replays when its connection returns or when it is shown again. Its start and
 * its reconnect end the pauses of failed saves.
 */
export class SaveOutboxRetryPlugin extends LogicPlugin<
  PageInteractionsBackgroundDeps,
  Record<string, never>
> {
  private replayTurn = Semaphore.makeUnsafe(1);
  private openReplayRequests = 0;
  private replayed: ReplayedAccount = {};
  private stopSchedule: (() => void) | undefined;
  private hasAlarm = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private lastReconnectReplayAt = -Infinity;

  constructor(deps: PageInteractionsBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  protected async onCleanup(): Promise<void> {
    this.stopRetry();
  }

  stopRetry(): void {
    this.stopSchedule?.();
    this.stopSchedule = undefined;
  }

  /**
   * A page can start long after the last failure, or while a page that closed
   * during its replay still leases a save. The extension wakes up often and
   * keeps the pauses.
   */
  start(events: EmitEvents): Promise<void> {
    this.setupSaveOutboxRetry(events);
    return this.replayQueuedSaveRequests(events, {
      endsPauses: !this.hasAlarm,
    });
  }

  private setupSaveOutboxRetry(events: EmitEvents): void {
    if (this.stopSchedule) return;

    const { browser, connection } = this.deps;
    const replay = () => void this.replayQueuedSaveRequests(events);
    const stopAlarm = browser.onRepeatingAlarm((name) => {
      if (name === SAVE_OUTBOX_ALARM_NAME) replay();
    });
    if (stopAlarm) {
      this.stopSchedule = stopAlarm;
      this.hasAlarm = true;
      browser.createRepeatingAlarm(
        SAVE_OUTBOX_ALARM_NAME,
        SAVE_OUTBOX_RETRY_INTERVAL_MINUTES,
      );
      return;
    }

    // The browser gives no "online" event after an outage of the server, so
    // the interval stays necessary.
    const interval = setInterval(replay, SAVE_OUTBOX_RETRY_INTERVAL_MS);
    const stopVisible = browser.onPageVisible(replay);
    const stopOnline = connection.listenOnline(() =>
      this.scheduleReconnectReplay(events),
    );
    this.stopSchedule = () => {
      clearInterval(interval);
      stopVisible();
      stopOnline();
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    };
  }

  /** The waiting replay reads all saves, so it also answers later events. */
  private scheduleReconnectReplay(events: EmitEvents): void {
    if (this.reconnectTimer !== undefined) return;
    const nextAllowedAt = this.lastReconnectReplayAt + RECONNECT_MIN_GAP_MS;
    this.reconnectTimer = setTimeout(
      () => {
        this.reconnectTimer = undefined;
        this.lastReconnectReplayAt = Date.now();
        void this.replayQueuedSaveRequests(events, { endsPauses: true });
      },
      Math.max(RECONNECT_DELAY_MS, nextAllowedAt - Date.now()),
    );
  }

  /**
   * One request runs at a time. A request during a replay ends with it when the
   * account is the same. After a change of the account it starts its own replay,
   * and so it does to end the pauses: the running one can have failed before.
   */
  replayQueuedSaveRequests = async (
    events: EmitEvents,
    { endsPauses = false } = {},
  ): Promise<void> => {
    const { signal } = this;
    await Effect.runPromiseExit(this.replayInTurn(events, signal, endsPauses), {
      signal,
    });
  };

  private replayInTurn(
    events: EmitEvents,
    signal: AbortSignal,
    endsPauses: boolean,
  ) {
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
              endsPauses ? {} : this.replayed,
              { endsPauses },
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
