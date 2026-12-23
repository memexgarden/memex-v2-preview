import {
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import { INSTAGRAM_VIDEO_MUTED_PREFERENCE_STORAGE_KEY } from "../types";

export interface InstagramVideoMutedPreferenceStorageInterface {
  getForTab(tabId: number, read?: StorageReadOptions): Promise<boolean | null>;
  setForTab(tabId: number, muted: boolean): Promise<void>;
}

type InjectionResult<Result> = Omit<
  chrome.scripting.InjectionResult,
  "result"
> & {
  result?: Result;
};

type WritePreferenceScript = (injection: {
  target: chrome.scripting.InjectionTarget;
  world: chrome.scripting.ExecutionWorld;
  args: [key: string, muted: boolean];
  func: (key: string, muted: boolean) => boolean;
}) => Promise<InjectionResult<boolean>[]>;

export class InstagramVideoMutedPreferenceStorage implements InstagramVideoMutedPreferenceStorageInterface {
  constructor(
    private readonly deps: {
      scripting: Pick<typeof chrome.scripting, "executeScript">;
    },
  ) {}

  async getForTab(
    tabId: number,
    read?: StorageReadOptions,
  ): Promise<boolean | null> {
    try {
      const [result] = await readStorage(read, () =>
        this.deps.scripting.executeScript({
          target: { tabId },
          world: "MAIN",
          args: [INSTAGRAM_VIDEO_MUTED_PREFERENCE_STORAGE_KEY],
          func: (key?: string): boolean | null => {
            if (!key) return null;
            try {
              const value = window.localStorage.getItem(key);
              return value === "true" ? true : value === "false" ? false : null;
            } catch {
              return null;
            }
          },
        }),
      );
      return typeof result?.result === "boolean" ? result.result : null;
    } catch {
      read?.signal?.throwIfAborted();
      return null;
    }
  }

  async setForTab(tabId: number, muted: boolean): Promise<void> {
    const [result] = await (
      this.deps.scripting.executeScript as unknown as WritePreferenceScript
    )({
      target: { tabId },
      world: "MAIN",
      args: [INSTAGRAM_VIDEO_MUTED_PREFERENCE_STORAGE_KEY, muted],
      func: (key: string, value: boolean) => {
        window.localStorage.setItem(key, String(value));
        return true;
      },
    });
    if (result?.result !== true) {
      throw new Error("Could not save the Instagram mute preference");
    }
  }
}
