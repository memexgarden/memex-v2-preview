import { Effect } from "effect";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import type {
  GlobalUICachedBulkImportProgressState,
  GlobalUIUnsavedAnnotationSavesStorage,
  GlobalUIStorageInterface,
} from "./types";

const SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_KEY =
  "dashboardSaveContentBulkImportProgressJobs:v1";
function progressKey(userId?: string): string {
  return `${SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_KEY}:${userId ?? "signed-out"}`;
}

const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });

const ASK_AI_DEBUG_STORAGE_KEY = "__MEMEX_DEBUG_ASK_AI";
const UNSAVED_ANNOTATION_SAVES_STORAGE_KEY =
  "memex-unsaved-annotation-saves-v1";

export class GlobalUIStorage implements GlobalUIStorageInterface {
  constructor(private readonly deps: { storage: BrowserStorageArea }) {}

  getSaveContentBulkImportProgressCache(
    userId?: string,
  ): Effect.Effect<unknown, unknown> {
    const { storage } = this.deps;
    const key = progressKey(userId);
    // Old versions stored the progress without an account, so no account gets it.
    const oldKey = SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_KEY;
    return Effect.gen(function* () {
      const values = yield* attempt(() => storage.get([key, oldKey]));
      if (values[oldKey] != null) yield* attempt(() => storage.remove(oldKey));
      return values[key] ?? null;
    });
  }

  setSaveContentBulkImportProgressCache(
    value: GlobalUICachedBulkImportProgressState,
  ): Effect.Effect<void, unknown> {
    return attempt(() =>
      this.deps.storage.set({ [progressKey(value.userId)]: value }),
    );
  }

  clearSaveContentBulkImportProgressCache(
    userId?: string,
  ): Effect.Effect<void, unknown> {
    return attempt(() => this.deps.storage.remove(progressKey(userId)));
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
