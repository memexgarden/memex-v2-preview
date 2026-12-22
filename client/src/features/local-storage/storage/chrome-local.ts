import { WEB_STORAGE_AREA_KEY_PREFIX } from "./types";

export class WebChromeLocalStorageAdapter {
  constructor(
    private readonly deps: {
      storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
    },
  ) {}

  async get(
    keys?: string | string[] | Record<string, unknown> | null,
  ): Promise<Record<string, unknown>> {
    if (keys == null) {
      return {};
    }

    const result: Record<string, unknown> = {};
    const keyList = Array.isArray(keys)
      ? keys
      : typeof keys === "string"
        ? [keys]
        : Object.keys(keys);
    for (const key of keyList) {
      const value = this.deps.storage.getItem(
        `${WEB_STORAGE_AREA_KEY_PREFIX}${key}`,
      );
      result[key] = value ? JSON.parse(value) : null;
    }
    return result;
  }

  async set(values: Record<string, unknown>): Promise<void> {
    for (const [key, value] of Object.entries(values)) {
      this.deps.storage.setItem(
        `${WEB_STORAGE_AREA_KEY_PREFIX}${key}`,
        JSON.stringify(value),
      );
    }
  }

  async remove(keys: string | string[]): Promise<void> {
    const keyList = Array.isArray(keys) ? keys : [keys];
    for (const key of keyList) {
      this.deps.storage.removeItem(`${WEB_STORAGE_AREA_KEY_PREFIX}${key}`);
    }
  }
}
