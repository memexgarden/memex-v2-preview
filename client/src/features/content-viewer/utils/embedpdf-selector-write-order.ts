import { Cause, Effect, Result } from "effect";
import { TaskExitError } from "@app/common/features/core/logic/logic-task";
import { PAGE_SAVE_SKIPPED } from "@/features/core/logic/keyed-saves-plugin";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type {
  PdfRendererContext,
  PersistedEmbedPdfSelector,
} from "./pdf-renderer-types";

type SelectorWrites = {
  /** The key of the queue. It stays when the user loads. */
  queueKey: string;
  /** The account and the selector. */
  key: string;
  /** The number of writes that run or wait. */
  open: number;
  lastTurn: number;
  /** The selector that the server has. `null` when its creation failed. */
  stored: PersistedEmbedPdfSelector | null;
  /** Whether a save of the annotation replaced the stored selector. */
  rebuilt: boolean;
};

type SelectorWriteTurn = {
  writes: Pick<SelectorWrites, "stored" | "rebuilt">;
  isSameAccount(): boolean;
  /** Whether the reader has not changed the selector again. */
  isNewest(): boolean;
};

/**
 * The failure that the caller of a write gets. The queue logs a defect, so the
 * caller gets it in the form that says so.
 */
function failForCaller(cause: Cause.Cause<unknown>) {
  const defect = Cause.findDefect(cause);
  return Result.isSuccess(Cause.findError(cause)) || Result.isFailure(defect)
    ? Effect.failCause(cause)
    : Effect.fail(
        new TaskExitError({
          kind: "defect",
          error: defect.success,
          message: "An unexpected error occurred",
          reported: true,
        }),
      );
}

// The app owns the writes, because a write can run longer than its viewer.
const writesByApp = new WeakMap<object, Map<string, SelectorWrites>>();

/**
 * Runs the writes of one selector in the order of the reader's actions. A
 * write that waits does not run for another account.
 *
 * `KeyedSavesPlugin` of the app is the queue. A write that waits behind a
 * failed write does not run, and its caller gets a failure. It was made from
 * what the reader saw, so it can have the values of the failed write, or
 * change a selector that was never stored. Only a write with
 * `runsAfterFailure` still runs.
 */
export function submitSelectorWrite<A>(params: {
  globalLogic: {
    state: Pick<PdfRendererContext["globalLogic"]["state"], "user">;
    plugins: Pick<
      PdfRendererContext["globalLogic"]["plugins"],
      "highlightSaves"
    >;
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
        queueKey: key,
        key,
        open: 0,
        lastTurn: 0,
        stored: params.stored ?? null,
        rebuilt: false,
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
    const undo = Effect.sync(() => {
      if (isSameAccount()) params.undo?.(writes.stored);
    });
    let hasStarted = false;
    let result: Effect.Effect<A, unknown> | null = null;
    const write = Effect.suspend(() => {
      hasStarted = true;
      if (!isSameAccount()) return Effect.fail(new AccountChangedError());
      return params.write({
        writes,
        isSameAccount,
        isNewest: () => writes.lastTurn === turn,
      });
    }).pipe(
      Effect.tapCause(() => undo),
      Effect.tap((value) =>
        Effect.sync(() => {
          result = Effect.succeed(value);
        }),
      ),
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          result = failForCaller(cause);
        }),
      ),
      Effect.asVoid,
    );
    const save = Effect.promise(() =>
      globalLogic.plugins.highlightSaves.save(writes.queueKey, () => write),
    );
    return Effect.gen(function* () {
      // The queue skips each write behind a failed one, also a delete. A
      // delete sends only the ID, so it asks again until the queue starts it.
      yield* Effect.repeat(save, {
        while: () => params.runsAfterFailure === true && !hasStarted,
      });
      if (result) return yield* result;
      yield* undo;
      return yield* Effect.fail(
        isSameAccount()
          ? new Error(PAGE_SAVE_SKIPPED)
          : new AccountChangedError(),
      );
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          writes.open -= 1;
          if (writes.open === 0) bySelector.delete(writes.key);
        }),
      ),
    );
  });
}
