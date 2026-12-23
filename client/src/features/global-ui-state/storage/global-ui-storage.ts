import {
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import type {
  GlobalUICachedBulkImportProgressState,
  GlobalUIUnsavedAnnotationSavesStorage,
  GlobalUIStorageInterface,
} from "./types";

const SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_KEY =
  "dashboardSaveContentBulkImportProgressJobs:v1";
const ASK_AI_DEBUG_STORAGE_KEY = "__MEMEX_DEBUG_ASK_AI";
const UNSAVED_ANNOTATION_SAVES_STORAGE_KEY =
  "memex-unsaved-annotation-saves-v1";

export class GlobalUIStorage implements GlobalUIStorageInterface {
  constructor(private readonly deps: { storage: BrowserStorageArea }) {}

  getSaveContentBulkImportProgressCache(
    read?: StorageReadOptions,
  ): Promise<unknown> {
    return readStorage(read, () =>
      this.deps.storage.get(SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_KEY),
    ).then(
      (values) => values[SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_KEY] ?? null,
    );
  }

  setSaveContentBulkImportProgressCache(
    value: GlobalUICachedBulkImportProgressState,
  ): Promise<void> {
    return this.deps.storage.set({
      [SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_KEY]: value,
    });
  }

  clearSaveContentBulkImportProgressCache(): Promise<void> {
    return this.deps.storage.remove(
      SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_KEY,
    );
  }

  async getAskAiDebugPreference(read?: StorageReadOptions): Promise<boolean> {
    const values = await readStorage(read, () =>
      this.deps.storage.get(ASK_AI_DEBUG_STORAGE_KEY),
    );
    const value = values[ASK_AI_DEBUG_STORAGE_KEY];
    return value === true || value === "true";
  }

  getUnsavedAnnotationSaves(read?: StorageReadOptions): Promise<unknown> {
    return readStorage(read, () =>
      this.deps.storage.get(UNSAVED_ANNOTATION_SAVES_STORAGE_KEY),
    ).then((values) => values[UNSAVED_ANNOTATION_SAVES_STORAGE_KEY] ?? null);
  }

  setUnsavedAnnotationSaves(
    value: GlobalUIUnsavedAnnotationSavesStorage,
  ): Promise<void> {
    return this.deps.storage.set({
      [UNSAVED_ANNOTATION_SAVES_STORAGE_KEY]: value,
    });
  }

  clearUnsavedAnnotationSaves(): Promise<void> {
    return this.deps.storage.remove(UNSAVED_ANNOTATION_SAVES_STORAGE_KEY);
  }
}
