import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type {
  BulkImportProgressUpdate,
  UnsavedAnnotationSavesUpdate,
} from "../storage/types";

export type GlobalUIBackgroundEvent = { type: "nothing" };

export interface GlobalUIBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<GlobalUIBackgroundEvent> {
  getSaveContentBulkImportProgressCache(userId?: string): Promise<unknown>;
  setSaveContentBulkImportProgressCache(
    value: BulkImportProgressUpdate,
  ): Promise<void>;
  clearSaveContentBulkImportProgressCache(
    userId?: string,
    knownJobIds?: string[],
  ): Promise<void>;
  getAskAiDebugPreference(): Promise<boolean>;
  getUnsavedAnnotationSaves(): Promise<unknown>;
  setUnsavedAnnotationSaves(value: UnsavedAnnotationSavesUpdate): Promise<void>;
  clearUnsavedAnnotationSaves(): Promise<void>;
}
