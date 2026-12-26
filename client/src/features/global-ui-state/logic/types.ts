import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type {
  GlobalUICachedBulkImportProgressState,
  UnsavedAnnotationSavesUpdate,
} from "../storage/types";

export type GlobalUIBackgroundEvent = { type: "nothing" };

/**
 * What one tab changed. The other stored jobs stay, because another tab can
 * own them.
 */
export type BulkImportProgressUpdate = GlobalUICachedBulkImportProgressState & {
  change:
    | {
        /** Each stored job of this list that is not in `jobs` is removed. */
        knownJobIds: string[];
        /**
         * The jobs that this tab never stored. Another job of `jobs` that is
         * not stored any more was finished by another tab.
         */
        newJobIds: string[];
      }
    | {
        /** The saved links that the app has loaded. `jobs` is not used. */
        fetchedRequestIds: string[];
      };
};

export interface GlobalUIBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<GlobalUIBackgroundEvent> {
  getSaveContentBulkImportProgressCache(userId?: string): Promise<unknown>;
  setSaveContentBulkImportProgressCache(
    value: BulkImportProgressUpdate,
  ): Promise<void>;
  clearSaveContentBulkImportProgressCache(
    userId?: string,
    /** Removes only these jobs. Without it, all jobs are removed. */
    knownJobIds?: string[],
  ): Promise<void>;
  getAskAiDebugPreference(): Promise<boolean>;
  getUnsavedAnnotationSaves(): Promise<unknown>;
  setUnsavedAnnotationSaves(value: UnsavedAnnotationSavesUpdate): Promise<void>;
  clearUnsavedAnnotationSaves(): Promise<void>;
}
