import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type {
  GlobalUICachedBulkImportProgressState,
  GlobalUIUnsavedAnnotationSavesStorage,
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
  setUnsavedAnnotationSaves(
    value: GlobalUIUnsavedAnnotationSavesStorage & {
      change?: {
        userId: string;
        annotationId: string;
        savedAt: number;
        remove: boolean;
      };
    },
  ): Promise<void>;
  clearUnsavedAnnotationSaves(): Promise<void>;
}
