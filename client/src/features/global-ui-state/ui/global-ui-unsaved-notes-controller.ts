import { Effect, Semaphore } from "effect";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { withFullReferences } from "./note-save-draft";
import type {
  UnsavedAnnotationSaveEntry,
  UnsavedAnnotationSavesStorage,
} from "./annotation-save-types";
import type { GlobalUIPartDeps } from "./global-ui-host";

/** Keeps the text of the notes that are not saved yet on this device. */
export class GlobalUIUnsavedNotesController {
  constructor(private readonly deps: Pick<GlobalUIPartDeps, "bgModules">) {}

  async getUnsavedAnnotationSaveEntries(): Promise<
    UnsavedAnnotationSaveEntry[]
  > {
    const stored =
      (await this.deps.bgModules.globalUI.getUnsavedAnnotationSaves()) as UnsavedAnnotationSavesStorage | null;

    return Array.isArray(stored?.entries) ? stored.entries : [];
  }

  private readonly backupLock = Semaphore.makeUnsafe(1);

  private updateBackups(
    entry: UnsavedAnnotationSaveEntry,
    { remove = false, keepsPageData = false } = {},
  ): Effect.Effect<void, unknown> {
    return this.backupLock.withPermit(
      Effect.gen({ self: this }, function* () {
        const userId = entry.noteEntity.user_id;
        if (!userId) return yield* Effect.fail(new AccountChangedError());
        const current = yield* Effect.tryPromise({
          try: () => this.getUnsavedAnnotationSaveEntries(),
          catch: (error) => error,
        });
        const others = current.filter(
          (item) =>
            item.annotationId !== entry.annotationId ||
            item.noteEntity.user_id !== userId ||
            item.savedAt > entry.savedAt,
        );
        if (remove && others.length === current.length) return;
        const earlier = keepsPageData
          ? current.find(
              (item) =>
                item.annotationId === entry.annotationId &&
                item.noteEntity.user_id === userId,
            )
          : undefined;
        const stored = earlier
          ? withFullReferences(entry, earlier.unsavedReferences)
          : entry;
        yield* Effect.tryPromise({
          try: () =>
            this.deps.bgModules.globalUI.setUnsavedAnnotationSaves({
              entries: remove ? others : [stored, ...others],
              change: {
                userId,
                annotationId: entry.annotationId,
                savedAt: entry.savedAt,
                remove,
              },
            }),
          catch: (error) => error,
        });
      }),
    );
  }

  /** `keepsPageData` keeps the full references of the earlier draft. */
  upsertUnsavedAnnotationSaveEntry(
    entry: UnsavedAnnotationSaveEntry,
    options?: { keepsPageData: boolean },
  ) {
    return this.updateBackups(entry, options);
  }

  removeUnsavedAnnotationSaveEntries(entry: UnsavedAnnotationSaveEntry) {
    return this.updateBackups(entry, { remove: true });
  }

  /** True while this device still has this text of the note. */
  hasUnsavedAnnotationSaveEntry({
    annotationId,
    noteEntity,
    savedAt,
  }: UnsavedAnnotationSaveEntry) {
    return Effect.map(
      Effect.tryPromise({
        try: () => this.getUnsavedAnnotationSaveEntries(),
        catch: (error) => error,
      }),
      (entries) =>
        entries.some(
          (item) =>
            item.annotationId === annotationId &&
            item.noteEntity.user_id === noteEntity.user_id &&
            item.savedAt === savedAt,
        ),
    );
  }

  /**
   * Keeps the text of a slow save on this device. The mark shows the note with
   * its retry button when the tab closes before the save ends.
   */
  keepDraftOfSlowSave(
    entry: UnsavedAnnotationSaveEntry,
    options?: { keepsPageData: boolean },
  ): Effect.Effect<boolean> {
    return this.updateBackups(
      { ...entry, noteEntity: { ...entry.noteEntity, localSaveFailed: true } },
      options,
    ).pipe(Effect.isSuccess);
  }
}
