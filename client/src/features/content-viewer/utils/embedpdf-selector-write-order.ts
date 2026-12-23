import { Effect, Semaphore } from "effect";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type {
  PdfRendererContext,
  PersistedEmbedPdfSelector,
} from "./pdf-renderer-types";

type SelectorWrites = {
  lock: Semaphore.Semaphore;
  /** The number of writes that run or wait. */
  open: number;
  lastTurn: number;
  /** The selector that the server has, as far as this app knows. */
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

// The app owns the order, because a write can run longer than its viewer.
const writesByApp = new WeakMap<object, Map<string, SelectorWrites>>();

/**
 * Runs the writes of one selector in the order of the reader's actions. A
 * write that waits does not run for another account.
 */
export function submitSelectorWrite<A>(params: {
  globalLogic: {
    state: Pick<PdfRendererContext["globalLogic"]["state"], "user">;
  };
  selectorId: string;
  /** The account of the reader's action. */
  userId: string | undefined;
  /** The selector from before the change. */
  stored?: PersistedEmbedPdfSelector;
  write(turn: SelectorWriteTurn): Effect.Effect<A, unknown>;
}): Effect.Effect<A, unknown> {
  const { globalLogic, selectorId, userId } = params;
  return Effect.suspend(() => {
    const bySelector = writesByApp.get(globalLogic) ?? new Map();
    writesByApp.set(globalLogic, bySelector);
    const writes: SelectorWrites = bySelector.get(selectorId) ?? {
      lock: Semaphore.makeUnsafe(1),
      open: 0,
      lastTurn: 0,
      stored: null,
      rebuilt: false,
    };
    bySelector.set(selectorId, writes);
    writes.stored ??= params.stored ?? null;
    writes.open += 1;
    writes.lastTurn += 1;
    const turn = writes.lastTurn;
    // The user can still load when the write is submitted.
    const isSameAccount = () =>
      userId === undefined || globalLogic.state.user?.id === userId;
    return writes.lock
      .withPermit(
        Effect.suspend(() =>
          isSameAccount()
            ? params.write({
                writes,
                isSameAccount,
                isNewest: () => writes.lastTurn === turn,
              })
            : Effect.fail(new AccountChangedError()),
        ),
      )
      .pipe(
        Effect.ensuring(
          Effect.sync(() => {
            writes.open -= 1;
            if (writes.open === 0) bySelector.delete(selectorId);
          }),
        ),
      );
  });
}
