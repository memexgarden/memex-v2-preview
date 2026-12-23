import { Effect, Exit } from "effect";
import { KeyedSavesPlugin } from "@/features/core/logic/keyed-saves-plugin";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type {
  PdfRendererContext,
  PersistedEmbedPdfSelector,
} from "./pdf-renderer-types";

type SelectorWrites = {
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

// The app owns the queue, because a write can run longer than its viewer.
const writesByApp = new WeakMap<
  object,
  { queue: KeyedSavesPlugin; bySelector: Map<string, SelectorWrites> }
>();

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
    const app = writesByApp.get(globalLogic) ?? {
      queue: new KeyedSavesPlugin(),
      bySelector: new Map<string, SelectorWrites>(),
    };
    writesByApp.set(globalLogic, app);
    const { queue, bySelector } = app;
    const writes: SelectorWrites = bySelector.get(selectorId) ?? {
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
    const write = Effect.suspend(() =>
      isSameAccount()
        ? params.write({
            writes,
            isSameAccount,
            isNewest: () => writes.lastTurn === turn,
          })
        : Effect.fail(new AccountChangedError()),
    );
    // The queue skips the saves after a failed one. A delete must run also
    // after a failed color, so the queue gets no failure: the caller gets it.
    let result: Exit.Exit<A, unknown> = Exit.interrupt();
    return Effect.promise(() =>
      queue.save(selectorId, () =>
        Effect.exit(write).pipe(
          Effect.map((exit) => {
            result = exit;
          }),
        ),
      ),
    ).pipe(
      Effect.flatMap(() => result),
      Effect.ensuring(
        Effect.sync(() => {
          writes.open -= 1;
          if (writes.open === 0) bySelector.delete(selectorId);
        }),
      ),
    );
  });
}
