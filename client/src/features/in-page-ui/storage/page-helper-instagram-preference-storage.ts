import { INSTAGRAM_VIDEO_MUTED_PREFERENCE_STORAGE_KEY } from "@/features/instagram/types";
import type { PageHelperInstagramPreferenceStorageInterface } from "../ui/page-helper/types";

export class PageHelperInstagramPreferenceStorage implements PageHelperInstagramPreferenceStorageInterface {
  constructor(
    private readonly deps: {
      getStorage: () => Pick<Storage, "getItem" | "setItem">;
    },
  ) {}

  get(): boolean | null {
    try {
      const value = this.deps
        .getStorage()
        .getItem(INSTAGRAM_VIDEO_MUTED_PREFERENCE_STORAGE_KEY);
      return value === "true" ? true : value === "false" ? false : null;
    } catch {
      // Page storage can be unavailable in privacy modes.
      return null;
    }
  }

  set(muted: boolean): void {
    try {
      this.deps
        .getStorage()
        .setItem(INSTAGRAM_VIDEO_MUTED_PREFERENCE_STORAGE_KEY, String(muted));
    } catch {
      // Page storage can be unavailable in privacy modes.
    }
  }
}
