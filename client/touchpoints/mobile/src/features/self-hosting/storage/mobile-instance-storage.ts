import type { MemexInstanceDiscovery } from "@app/common/features/self-hosting/types";
import type { MobileStorageModules } from "~/features/core/storage/types";

export const SELECTED_MOBILE_ORIGIN_KEY = "memex-mobile-selected-origin:v1";

const instanceKey = (origin: string) => `memex-mobile-instance:v1:${origin}`;

type AsyncStorage = MobileStorageModules["asyncStorage"];

/** Keeps the server that the person selected, and what each server said about itself. */
export class MobileInstanceStorage {
  constructor(
    private readonly deps: {
      asyncStorage: AsyncStorage;
      /** The app reads the selected server at its start, before other storage is ready. */
      getBootKeyStorage: () => AsyncStorage;
    },
  ) {}

  storeSelectedOrigin(origin: string | null): Promise<void> {
    const storage = this.deps.getBootKeyStorage();
    return origin === null
      ? storage.removeItem(SELECTED_MOBILE_ORIGIN_KEY)
      : storage.setItem(SELECTED_MOBILE_ORIGIN_KEY, origin);
  }

  async readInstance(origin: string): Promise<MemexInstanceDiscovery | null> {
    const stored = await this.deps.asyncStorage.getItem(instanceKey(origin));
    if (!stored) return null;
    let value: unknown;
    try {
      value = JSON.parse(stored);
    } catch {
      return null;
    }
    const { memexInstanceDiscoverySchema } =
      await import("@app/common/features/self-hosting/utils/contracts");
    const result = memexInstanceDiscoverySchema.safeParse(value);
    return result.success && result.data.publicOrigin === origin
      ? result.data
      : null;
  }

  rememberInstance(instance: MemexInstanceDiscovery): Promise<void> {
    return this.deps.asyncStorage.setItem(
      instanceKey(instance.publicOrigin),
      JSON.stringify(instance),
    );
  }
}
