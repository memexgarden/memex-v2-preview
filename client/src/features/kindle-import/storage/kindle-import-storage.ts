import { Effect } from "effect";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import type {
  KindleHeldHighlights,
  KindleImportStorageInterface,
} from "./types";

const KINDLE_ALARM_ENABLED_LOCAL_KEY = "memex-kindle-import-sync-enabled";
const HELD_HIGHLIGHTS_LOCAL_KEY_PREFIX = "memex-kindle-import-held-highlights:";

export class KindleImportStorage implements KindleImportStorageInterface {
  constructor(
    private readonly deps: { storage: Pick<BrowserStorageArea, "get" | "set"> },
  ) {}

  async getAlarmEnabled(): Promise<boolean | null> {
    const values = await this.deps.storage.get(KINDLE_ALARM_ENABLED_LOCAL_KEY);
    const value = values[KINDLE_ALARM_ENABLED_LOCAL_KEY];
    return typeof value === "boolean" ? value : null;
  }

  async setAlarmEnabled(enabled: boolean): Promise<void> {
    await this.deps.storage.set({ [KINDLE_ALARM_ENABLED_LOCAL_KEY]: enabled });
  }

  getHeldHighlights(
    userId: string,
  ): Effect.Effect<KindleHeldHighlights | null, unknown> {
    const key = `${HELD_HIGHLIGHTS_LOCAL_KEY_PREFIX}${userId}`;
    return Effect.tryPromise({
      try: () => this.deps.storage.get(key),
      catch: (error) => error,
    }).pipe(
      Effect.map(
        (values) => (values[key] as KindleHeldHighlights | undefined) ?? null,
      ),
    );
  }

  setHeldHighlights(
    userId: string,
    held: KindleHeldHighlights,
  ): Effect.Effect<void, unknown> {
    return Effect.tryPromise({
      try: async () => {
        await this.deps.storage.set({
          [`${HELD_HIGHLIGHTS_LOCAL_KEY_PREFIX}${userId}`]: held,
        });
      },
      catch: (error) => error,
    });
  }
}
