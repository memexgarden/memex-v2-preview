import { Deferred, Effect, Result } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { TagsGlobalLogicPluginState } from "@/features/tag-picker/types";
import {
  undoInTagLibrary,
  type ShownChange,
  type TagLibrary,
} from "@/features/tag-picker/utils/tag-library-updates";

/** A shown change whose save has not ended. */
export interface PendingLibraryChange extends ShownChange<TagLibrary> {
  userId: string | undefined;
  ended: Deferred.Deferred<void>;
}

export interface LibraryChange<A> {
  /** Gives nothing when there is nothing to change. */
  prepare: () =>
    | {
        /** What the views show at once. */
        shown?: Partial<TagsGlobalLogicPluginState>;
        /** Reports its own failure. */
        save: Effect.Effect<A, unknown>;
        /** True when the views show something else than the server stored. */
        needsReload?: (saved: A) => boolean;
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
    countSave(): void;
    reload(): Promise<unknown>;
    showError(message: string, error: unknown): void;
  },
  change: LibraryChange<A>,
): Promise<A | undefined> {
  return runBoundaryEffect(
    Effect.uninterruptible(
      Effect.gen(function* () {
        const userId = library.getUserId();
        const before = library.getState();
        const write = yield* Effect.try({
          try: change.prepare,
          catch: (error) => error,
        });
        if (!write) return undefined;
        const pending: PendingLibraryChange = {
          userId,
          ended: yield* Deferred.make<void>(),
          before,
          shown: { ...before, ...write.shown },
        };
        library.pendingChanges.add(pending);
        if (write.shown) library.show(write.shown);
        const saved = yield* Effect.result(write.save);
        const changes = [...library.pendingChanges];
        library.pendingChanges.delete(pending);
        yield* Deferred.succeed(pending.ended, undefined);
        if (library.getUserId() !== userId) return undefined;
        if (Result.isSuccess(saved)) {
          library.countSave();
          // The load reports its own failure.
          if (write.needsReload?.(saved.success))
            yield* Effect.ignore(cacheRead(() => library.reload()));
          return saved.success;
        }
        // The new load can fail too, for example without a connection.
        if (write.shown) {
          library.show(undoInTagLibrary(library.getState(), pending));
          // A later change that fails too undoes only its own part. So this
          // change leaves both of its sides.
          for (const later of changes.slice(changes.indexOf(pending) + 1)) {
            later.before = undoInTagLibrary(later.before, pending);
            later.shown = undoInTagLibrary(later.shown, pending);
          }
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
