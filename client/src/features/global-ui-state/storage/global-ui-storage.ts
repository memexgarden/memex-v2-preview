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

type DraftKey = { userId: string; annotationId: string; savedAt: number };
type Draft = GlobalUIUnsavedAnnotationSavesStorage["entries"][number];

export class GlobalUIStorage implements GlobalUIStorageInterface {
  constructor(
    private readonly deps: { storage: BrowserStorageArea; locks: LockManager },
  ) {}

  getSaveContentBulkImportProgressCache(): Promise<unknown> {
    return this.deps.storage
      .get(SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_KEY)
      .then(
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

  async getAskAiDebugPreference(): Promise<boolean> {
    const values = await this.deps.storage.get(ASK_AI_DEBUG_STORAGE_KEY);
    const value = values[ASK_AI_DEBUG_STORAGE_KEY];
    return value === true || value === "true";
  }

  getUnsavedAnnotationSaves(): Promise<unknown> {
    return this.deps.storage
      .get(UNSAVED_ANNOTATION_SAVES_STORAGE_KEY)
      .then((values) => values[UNSAVED_ANNOTATION_SAVES_STORAGE_KEY] ?? null);
  }

  private drafts(): Promise<Draft[]> {
    return this.getUnsavedAnnotationSaves().then((value) => {
      const stored = value as GlobalUIUnsavedAnnotationSavesStorage | null;
      return Array.isArray(stored?.entries) ? stored.entries : [];
    });
  }

  hasDraft(key: DraftKey) {
    return this.drafts().then((entries) =>
      entries.some(
        (entry) =>
          entry.annotationId === key.annotationId &&
          entry.noteEntity.user_id === key.userId &&
          entry.savedAt === key.savedAt,
      ),
    );
  }

  removeDraft(key: DraftKey) {
    return this.setUnsavedAnnotationSaves({
      entries: [],
      change: { ...key, remove: true },
    });
  }

  setUnsavedAnnotationSaves(
    value: GlobalUIUnsavedAnnotationSavesStorage & {
      change?: DraftKey & { remove: boolean };
    },
  ): Promise<void> {
    return this.deps.locks.request(UNSAVED_ANNOTATION_SAVES_STORAGE_KEY, () =>
      this.drafts().then((current) => {
        const { change } = value;
        let entries = value.entries;
        if (change) {
          const others = current.filter(
            (entry) =>
              entry.annotationId !== change.annotationId ||
              entry.noteEntity.user_id !== change.userId ||
              entry.savedAt > change.savedAt,
          );
          if (
            !change.remove &&
            others.some(
              (entry) =>
                entry.annotationId === change.annotationId &&
                entry.noteEntity.user_id === change.userId,
            )
          )
            return;
          entries = change.remove ? others : [value.entries[0], ...others];
        }
        if (entries.length === 0) return this.clearUnsavedAnnotationSaves();
        return this.deps.storage.set({
          [UNSAVED_ANNOTATION_SAVES_STORAGE_KEY]: { entries },
        });
      }),
    );
  }

  clearUnsavedAnnotationSaves(): Promise<void> {
    return this.deps.storage.remove(UNSAVED_ANNOTATION_SAVES_STORAGE_KEY);
  }
}
