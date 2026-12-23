import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type {
  GlobalUICachedBulkImportProgressState,
  UnsavedAnnotationSavesUpdate,
} from "../storage/types";

export type GlobalUIBackgroundEvent = { type: "nothing" };

export interface GlobalUIBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<GlobalUIBackgroundEvent> {
  getSaveContentBulkImportProgressCache(): Promise<unknown>;
  setSaveContentBulkImportProgressCache(
    value: GlobalUICachedBulkImportProgressState,
  ): Promise<void>;
  clearSaveContentBulkImportProgressCache(): Promise<void>;
  getAskAiDebugPreference(): Promise<boolean>;
  getUnsavedAnnotationSaves(): Promise<unknown>;
  setUnsavedAnnotationSaves(value: UnsavedAnnotationSavesUpdate): Promise<void>;
  clearUnsavedAnnotationSaves(): Promise<void>;
}
