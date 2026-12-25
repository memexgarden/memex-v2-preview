import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import type {
  KindleHeldHighlights,
  KindleHeldHighlightsStorageInterface,
} from "./types";

const HELD_HIGHLIGHTS_LOCAL_KEY_PREFIX = "memex-kindle-import-held-highlights:";

export class KindleHeldHighlightsStorage implements KindleHeldHighlightsStorageInterface {
  constructor(
    private readonly deps: { storage: Pick<BrowserStorageArea, "get" | "set"> },
  ) {}

  async get(userId: string): Promise<KindleHeldHighlights | null> {
    const key = `${HELD_HIGHLIGHTS_LOCAL_KEY_PREFIX}${userId}`;
    const values = await this.deps.storage.get(key);
    return (values[key] as KindleHeldHighlights | undefined) ?? null;
  }

  async set(userId: string, held: KindleHeldHighlights): Promise<void> {
    await this.deps.storage.set({
      [`${HELD_HIGHLIGHTS_LOCAL_KEY_PREFIX}${userId}`]: held,
    });
  }
}
