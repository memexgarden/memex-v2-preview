import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type {
  GlobalUICachedBulkImportProgressState,
  GlobalUIUnsavedAnnotationSavesStorage,
} from "../storage/types";

export type GlobalUIBackgroundEvent = { type: "nothing" };

export interface GlobalUIBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<GlobalUIBackgroundEvent> {
  getSaveContentBulkImportProgressCache(userId?: string): Promise<unknown>;
  setSaveContentBulkImportProgressCache(
    value: GlobalUICachedBulkImportProgressState,
  ): Promise<void>;
  clearSaveContentBulkImportProgressCache(userId?: string): Promise<void>;
  getAskAiDebugPreference(): Promise<boolean>;
  getUnsavedAnnotationSaves(): Promise<unknown>;
  setUnsavedAnnotationSaves(
    value: GlobalUIUnsavedAnnotationSavesStorage,
  ): Promise<void>;
  clearUnsavedAnnotationSaves(): Promise<void>;
}
