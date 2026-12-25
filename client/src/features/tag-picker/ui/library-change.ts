import { Effect, Result } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { TagsGlobalLogicPluginState } from "@/features/tag-picker/types";
import { undoInTagLibrary } from "@/features/tag-picker/utils/tag-library-updates";

/** A shown change whose save has not ended. */
export interface PendingLibraryChange {
  before: Pick<TagsGlobalLogicPluginState, "tagFolders" | "tagEntities">;
}

export interface LibraryChange<A> {
  /** Gives nothing when there is nothing to change. */
  prepare: () =>
    | {
        /** What the views show at once. */
        shown?: Partial<TagsGlobalLogicPluginState>;
        /** Reports its own failure. */
        save: Effect.Effect<A, unknown>;
      }
    | undefined;
  /** The start of the message. Without it only the caller shows the failure. */
  failureMessage?: string;
  rejects?: boolean;
}

/**
 * Shows a change of the user's library and saves it. A failed save takes the
 * change back and loads the library again. An account that signs in during the
 * save sees no result and no failure of it.
 *
 * Rule W: the save and its failure message run to the end after cleanup, so
 * there is no signal.
 */
export function saveLibraryChange<A>(
  library: {
    getUserId(): string | undefined;
    getState(): TagsGlobalLogicPluginState;
    /** The oldest is first. */
    pendingChanges: Set<PendingLibraryChange>;
    show(change: Partial<TagsGlobalLogicPluginState>): void;
    reload(): Promise<unknown>;
    showError(message: string, error: unknown): void;
  },
  change: LibraryChange<A>,
): Promise<A | undefined> {
  return runBoundaryEffect(
    Effect.uninterruptible(
      Effect.gen(function* () {
        const userId = library.getUserId();
        const pending: PendingLibraryChange = { before: library.getState() };
        const write = yield* Effect.try({
          try: change.prepare,
          catch: (error) => error,
        });
        if (!write) return undefined;
        library.pendingChanges.add(pending);
        if (write.shown) library.show(write.shown);
        const saved = yield* Effect.result(write.save);
        const changes = [...library.pendingChanges];
        library.pendingChanges.delete(pending);
        if (library.getUserId() !== userId) return undefined;
        if (Result.isSuccess(saved)) return saved.success;
        // The new load can fail too, for example without a connection.
        if (write.shown) {
          const undone = { before: pending.before, shown: write.shown };
          library.show(undoInTagLibrary(library.getState(), undone));
          // A later change that fails too must not bring this one back.
          for (const later of changes.slice(changes.indexOf(pending) + 1))
            later.before = undoInTagLibrary(later.before, undone);
        }
        // The load reports its own failure.
        yield* Effect.ignore(cacheRead(() => library.reload()));
        if (library.getUserId() !== userId) return undefined;
        return yield* Effect.fail(saved.failure);
      }),
    ).pipe(
      Effect.catch((error) =>
        Effect.suspend(() => {
          if (change.failureMessage)
            library.showError(change.failureMessage, error);
          return change.rejects
            ? Effect.fail(error)
            : Effect.succeed(undefined);
        }),
      ),
    ),
  );
}
