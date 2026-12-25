import { Effect } from "effect";
import type { KindleImportSettings } from "@app/common/features/books/types";
import type { KindleImportBrowserServiceInterface } from "../services/types";
import type { KindleImportStorageInterface } from "../storage/types";

export const KINDLE_ALARM_NAME = "memex-kindle-import-sync";
const MIN_ALARM_PERIOD_MINUTES = 60;
export const DEFAULT_SYNCS_PER_DAY = 4;

export function normalizeSyncsPerDay(value: number | undefined): number {
  if (value == null || !Number.isFinite(value)) {
    return DEFAULT_SYNCS_PER_DAY;
  }
  return Math.max(1, Math.min(24, Math.round(value)));
}

/** Writes the stored flag first: after a failed alarm the next start tries again. */
export function applyKindleSchedule(
  {
    kindleImportStorage,
    browserService,
  }: {
    kindleImportStorage: Pick<KindleImportStorageInterface, "setAlarmEnabled">;
    browserService: KindleImportBrowserServiceInterface;
  },
  { enabled, syncsPerDay }: KindleImportSettings,
): Effect.Effect<void, unknown> {
  const request = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: (error) => error });
  return Effect.gen(function* () {
    yield* request(() => kindleImportStorage.setAlarmEnabled(enabled));
    if (!browserService.canScheduleAlarm()) return;
    if (!enabled) {
      yield* request(() => browserService.clearAlarm(KINDLE_ALARM_NAME));
      return;
    }
    const syncs =
      Number.isFinite(syncsPerDay) && syncsPerDay > 0
        ? syncsPerDay
        : DEFAULT_SYNCS_PER_DAY;
    yield* Effect.try({
      try: () =>
        browserService.scheduleAlarm({
          name: KINDLE_ALARM_NAME,
          periodInMinutes: Math.max(MIN_ALARM_PERIOD_MINUTES, 1440 / syncs),
        }),
      catch: (error) => error,
    });
  });
}
