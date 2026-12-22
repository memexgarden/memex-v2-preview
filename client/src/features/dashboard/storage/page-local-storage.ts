// The web app's storage area (`WebChromeLocalStorageAdapter`) keeps
// each value as JSON in the page's localStorage under this prefix.
import { WEB_STORAGE_AREA_KEY_PREFIX } from "@/features/local-storage/storage/chrome-local";
import type { PageLocalStorageInterface } from "./types";

/**
 * Reads the dashboard's persisted values synchronously from the page's
 * localStorage, where the web app's storage area keeps them, so the first
 * render of the dashboard can use them.
 */
export class PageLocalStorage implements PageLocalStorageInterface {
  constructor(
    private readonly deps: { localStorage: Pick<Storage, "getItem"> },
  ) {}

  getItem(key: string): unknown {
    try {
      const value = this.deps.localStorage.getItem(
        `${WEB_STORAGE_AREA_KEY_PREFIX}${key}`,
      );
      return value ? JSON.parse(value) : null;
    } catch {
      return null;
    }
  }
}
