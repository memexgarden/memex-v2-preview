import { Effect } from "effect";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import type {
  BulkImportProgressUpdate,
  GlobalUICachedBulkImportProgressState,
  GlobalUIUnsavedAnnotationSavesStorage,
  GlobalUIStorageInterface,
  UnsavedAnnotationSavesUpdate,
} from "./types";

const SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_KEY =
  "dashboardSaveContentBulkImportProgressJobs:v1";
function progressKey(userId?: string): string {
  return `${SAVE_CONTENT_BULK_IMPORT_PROGRESS_CACHE_KEY}:${userId ?? "signed-out"}`;
}

const ASK_AI_DEBUG_STORAGE_KEY = "__MEMEX_DEBUG_ASK_AI";
const UNSAVED_ANNOTATION_SAVES_STORAGE_KEY =
  "memex-unsaved-annotation-saves-v1";

type Draft = GlobalUIUnsavedAnnotationSavesStorage["entries"][number];
type DraftKey = Omit<
  NonNullable<UnsavedAnnotationSavesUpdate["change"]>,
  "remove"
>;

type ImportJob = GlobalUICachedBulkImportProgressState["jobs"][number];

const isFinished = ({ status, entityFetched }: ImportJob["items"][number]) =>
  status === "failed" || (status === "succeeded" && entityFetched === true);

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export class GlobalUIStorage implements GlobalUIStorageInterface {
  constructor(
    private readonly deps: {
      storage: BrowserStorageArea;
      /** Missing on an insecure origin, where the tabs cannot share a lock. */
      locks: LockManager | null | undefined;
    },
  ) {}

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
    value: BulkImportProgressUpdate,
  ): Effect.Effect<void, unknown> {
    const { change, jobs, userId } = value;
    return this.changeJobs(userId, (stored) => {
      if (!change) return jobs;
      if ("knownJobIds" in change) {
        const known = new Set(change.knownJobIds);
        return [...jobs, ...stored.filter((job) => !known.has(job.id))];
      }
      const fetched = new Set(change.fetchedRequestIds);
      return stored
        .map((job) => ({
          ...job,
          items: job.items.map((item) =>
            fetched.has(item.processingRequestId)
              ? { ...item, entityFetched: true }
              : item,
          ),
        }))
        .filter((job) => !job.items.every(isFinished));
    });
  }

  clearSaveContentBulkImportProgressCache(
    userId?: string,
    knownJobIds?: string[],
  ): Effect.Effect<void, unknown> {
    return this.changeJobs(userId, (stored) =>
      knownJobIds ? stored.filter((job) => !knownJobIds.includes(job.id)) : [],
    );
  }

  /** Reads and stores the jobs in one step, so that no tab loses a job. */
  private changeJobs(
    userId: string | undefined,
    change: (stored: ImportJob[]) => ImportJob[],
  ): Effect.Effect<void, unknown> {
    const { storage } = this.deps;
    const key = progressKey(userId);
    return this.withLock(
      key,
      Effect.gen(function* () {
        const values = yield* attempt(() => storage.get(key));
        const stored = values[
          key
        ] as GlobalUICachedBulkImportProgressState | null;
        const jobs = change(stored?.version === 1 ? stored.jobs : []);
        yield* attempt(() =>
          jobs.length
            ? storage.set({ [key]: { version: 1, userId, jobs } })
            : storage.remove(key),
        );
      }),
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

  private drafts(): Effect.Effect<Draft[], unknown> {
    return attempt(() => this.getUnsavedAnnotationSaves()).pipe(
      Effect.map((value) => {
        const stored = value as GlobalUIUnsavedAnnotationSavesStorage | null;
        return Array.isArray(stored?.entries) ? stored.entries : [];
      }),
    );
  }

  hasDraft(key: DraftKey): Effect.Effect<boolean, unknown> {
    return this.drafts().pipe(
      Effect.map((entries) =>
        entries.some(
          (entry) =>
            entry.annotationId === key.annotationId &&
            entry.noteEntity.user_id === key.userId &&
            entry.savedAt === key.savedAt,
        ),
      ),
    );
  }

  removeDraft(key: DraftKey): Effect.Effect<void, unknown> {
    return this.setUnsavedAnnotationSaves({
      entries: [],
      change: { ...key, remove: true },
    });
  }

  removeDeletedDrafts(params: {
    userId: string;
    annotationIds: string[];
    pageId?: string;
  }): Effect.Effect<void, unknown> {
    const { userId, annotationIds, pageId } = params;
    return this.withDraftLock(
      Effect.gen({ self: this }, function* () {
        const drafts = yield* this.drafts();
        const kept = drafts.filter(
          (entry) =>
            entry.noteEntity.user_id !== userId ||
            !(
              annotationIds.includes(entry.annotationId) ||
              (pageId !== undefined &&
                (entry.targetContentId === pageId ||
                  entry.relatedContentIds?.includes(pageId)))
            ),
        );
        if (kept.length < drafts.length) yield* this.storeDrafts(kept);
      }),
    );
  }

  /** Keeps a retry of the draft from undoing a later privacy change. */
  setDraftPrivacy(params: {
    userId: string;
    annotationId: string;
    isPrivate: boolean;
  }): Effect.Effect<void, unknown> {
    const isDraft = (entry: Draft) =>
      entry.annotationId === params.annotationId &&
      entry.noteEntity.user_id === params.userId;
    return this.withDraftLock(
      Effect.gen({ self: this }, function* () {
        const drafts = yield* this.drafts();
        if (!drafts.some(isDraft)) return;
        yield* this.storeDrafts(
          drafts.map((entry) => {
            if (!isDraft(entry)) return entry;
            const { private: _private, ...noteEntity } = entry.noteEntity;
            return {
              ...entry,
              noteEntity: params.isPrivate
                ? { ...noteEntity, private: true }
                : noteEntity,
            };
          }),
        );
      }),
    );
  }

  setUnsavedAnnotationSaves(
    value: UnsavedAnnotationSavesUpdate,
  ): Effect.Effect<void, unknown> {
    return this.withDraftLock(this.mergeDrafts(value));
  }

  private withDraftLock(work: Effect.Effect<void, unknown>) {
    return this.withLock(UNSAVED_ANNOTATION_SAVES_STORAGE_KEY, work);
  }

  private withLock(name: string, work: Effect.Effect<void, unknown>) {
    return Effect.acquireUseRelease(
      this.lock(name),
      () => Effect.uninterruptible(work),
      (release) => Effect.sync(release),
    );
  }

  /** Waits for the lock that all tabs share and returns its release. */
  private lock(name: string): Effect.Effect<() => void, unknown> {
    const { locks } = this.deps;
    if (!locks) return Effect.succeed(() => undefined);
    return attempt(
      () =>
        new Promise<() => void>((resolve, reject) => {
          locks
            .request(
              name,
              () => new Promise<void>((release) => resolve(release)),
            )
            .catch(reject);
        }),
    );
  }

  private mergeDrafts(
    value: UnsavedAnnotationSavesUpdate,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { change } = value;
      let entries = value.entries;
      if (change) {
        const isSameNote = (entry: Draft) =>
          entry.annotationId === change.annotationId &&
          entry.noteEntity.user_id === change.userId;
        const others = (yield* this.drafts()).filter(
          (entry) => !isSameNote(entry) || entry.savedAt > change.savedAt,
        );
        if (!change.remove && others.some(isSameNote)) return;
        entries = change.remove ? others : [value.entries[0], ...others];
      }
      yield* this.storeDrafts(entries);
    });
  }

  private storeDrafts(entries: Draft[]): Effect.Effect<void, unknown> {
    return attempt(() =>
      entries.length === 0
        ? this.clearUnsavedAnnotationSaves()
        : this.deps.storage.set({
            [UNSAVED_ANNOTATION_SAVES_STORAGE_KEY]: { entries },
          }),
    );
  }

  clearUnsavedAnnotationSaves(): Promise<void> {
    return this.deps.storage.remove(UNSAVED_ANNOTATION_SAVES_STORAGE_KEY);
  }
}
