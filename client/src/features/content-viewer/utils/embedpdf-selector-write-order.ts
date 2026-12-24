import { Effect, Exit } from "effect";
import {
  KeyedSavesPlugin,
  PAGE_SAVE_SKIPPED,
} from "@/features/core/logic/keyed-saves-plugin";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type {
  PdfRendererContext,
  PersistedEmbedPdfSelector,
} from "./pdf-renderer-types";

type SelectorWrites = {
  queue: KeyedSavesPlugin;
  /** The account and the selector. */
  key: string;
  /** The number of writes that run or wait. */
  open: number;
  lastTurn: number;
  /** The selector that the server has. `null` when its creation failed. */
  stored: PersistedEmbedPdfSelector | null;
  /** Whether a save of the annotation replaced the stored selector. */
  rebuilt: boolean;
  /** Whether the last write failed or was skipped. */
  hasFailed: boolean;
};

type SelectorWriteTurn = {
  writes: Pick<SelectorWrites, "stored" | "rebuilt">;
  isSameAccount(): boolean;
  /** Whether the reader has not changed the selector again. */
  isNewest(): boolean;
};

// The app owns the writes, because a write can run longer than its viewer.
const writesByApp = new WeakMap<object, Map<string, SelectorWrites>>();

/**
 * Runs the writes of one selector in the order of the reader's actions. A
 * write that waits does not run for another account.
 *
 * As in `KeyedSavesPlugin`, a write that waits behind a failed write does not
 * run, and its caller gets a failure. It was made from what the reader saw,
 * so it can have the values of the failed write, or change a selector that
 * was never stored. Only a write with `runsAfterFailure` still runs.
 */
export function submitSelectorWrite<A>(params: {
  globalLogic: {
    state: Pick<PdfRendererContext["globalLogic"]["state"], "user">;
  };
  selectorId: string;
  /** The account of the reader's action. */
  userId: string | undefined;
  /**
   * The stored selector from before the change. A write that waits for others
   * does not set it, because the reader can show a change that is not stored.
   */
  stored?: PersistedEmbedPdfSelector;
  /** Only for a write that needs nothing except the ID, such as a delete. */
  runsAfterFailure?: boolean;
  /** Shows the stored selector again after this write failed or was skipped. */
  undo?(stored: PersistedEmbedPdfSelector | null): void;
  write(turn: SelectorWriteTurn): Effect.Effect<A, unknown>;
}): Effect.Effect<A, unknown> {
  const { globalLogic, userId } = params;
  // A failure of one account must not skip a write of another account.
  const keyOf = (id = "") => `${id}:${params.selectorId}`;
  return Effect.suspend(() => {
    const bySelector =
      writesByApp.get(globalLogic) ?? new Map<string, SelectorWrites>();
    writesByApp.set(globalLogic, bySelector);
    const key = keyOf(userId);
    // The writes from before the user loaded are writes of this user.
    const writes: SelectorWrites = bySelector.get(key) ??
      bySelector.get(keyOf()) ?? {
        queue: new KeyedSavesPlugin(),
        key,
        open: 0,
        lastTurn: 0,
        stored: params.stored ?? null,
        rebuilt: false,
        hasFailed: false,
      };
    bySelector.delete(writes.key);
    writes.key = key;
    bySelector.set(key, writes);
    writes.open += 1;
    writes.lastTurn += 1;
    const turn = writes.lastTurn;
    // The user can still load when the write is submitted.
    const isSameAccount = () =>
      userId === undefined || globalLogic.state.user?.id === userId;
    const write = Effect.suspend(() => {
      if (!isSameAccount()) return Effect.fail(new AccountChangedError());
      if (writes.hasFailed && !params.runsAfterFailure) {
        return Effect.fail(new Error(PAGE_SAVE_SKIPPED));
      }
      return params.write({
        writes,
        isSameAccount,
        isNewest: () => writes.lastTurn === turn,
      });
    }).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          if (isSameAccount()) params.undo?.(writes.stored);
        }),
      ),
    );
    // The queue skips each save after a failed one, also a delete. So it gets
    // no failure, and `hasFailed` decides what is skipped.
    let result: Exit.Exit<A, unknown> = Exit.interrupt();
    return Effect.promise(() =>
      writes.queue.save(params.selectorId, () =>
        Effect.exit(write).pipe(
          Effect.map((exit) => {
            result = exit;
            writes.hasFailed = Exit.isFailure(exit);
          }),
        ),
      ),
    ).pipe(
      Effect.flatMap(() => result),
      Effect.ensuring(
        Effect.sync(() => {
          writes.open -= 1;
          if (writes.open === 0) bySelector.delete(writes.key);
        }),
      ),
    );
  });
}
