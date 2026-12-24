import { Effect } from "effect";
import type { KindleClippingsParseResult } from "@app/common/features/kindle-clippings/types";
import { withRpcSignal } from "@/features/web-extension-rpc/utils/with-rpc-signal";
import type { KindleClippingsToolLandingLogicDependencies } from "../ui/kindle-clippings-tool-landing-types";
import { getDateFilterFromPresetOptions } from "./kindle-clippings-date-filter";
import { enrichImportEffect } from "./kindle-clippings-enrichment-toggle";
import {
  getRestoredKindleClippingsToolLandingState,
  type KindleClippingsLandingOperationContext,
} from "./kindle-clippings-landing-state";
import {
  canRestoreImportState,
  shouldRefreshRestoredImportState,
} from "./kindle-clippings-restore-checks";

type Persistence = NonNullable<
  KindleClippingsToolLandingLogicDependencies["persistence"]
>;

export function loadParseTimeEffect(
  ctx: KindleClippingsLandingOperationContext,
  options: { persistence: Persistence; signal: AbortSignal },
): Effect.Effect<void, unknown> {
  const { persistence, signal } = options;
  return Effect.tryPromise({
    try: () => withRpcSignal(persistence, signal).getLastSuccessfulParseTime(),
    catch: (error) => error,
  }).pipe(
    Effect.map((lastSuccessfulParseAt) =>
      ctx.setState({
        lastSuccessfulParseAt,
        dateFilterFromPresetOptions: getDateFilterFromPresetOptions(
          lastSuccessfulParseAt,
        ),
      }),
    ),
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (signal.aborted) return;
        ctx.deps.logger.warn("Failed to load Kindle clipping parse timestamp", {
          error,
        });
      }),
    ),
  );
}

export function restoreImportEffect(
  ctx: KindleClippingsLandingOperationContext,
  options: {
    persistence: Persistence;
    refreshBooks: (parsed: KindleClippingsParseResult) => Promise<void>;
    signal: AbortSignal;
  },
): Effect.Effect<void, unknown> {
  const { persistence, refreshBooks, signal } = options;
  return Effect.gen(function* () {
    const storedImportState = yield* Effect.tryPromise({
      try: () => withRpcSignal(persistence, signal).getLastImportState(),
      catch: (error) => error,
    });
    if (!canRestoreImportState(storedImportState)) return;
    const restored = yield* Effect.try({
      try: () =>
        getRestoredKindleClippingsToolLandingState({
          storedImportState,
          inputs: ctx.inputs,
        }),
      catch: (error) => error,
    });
    ctx.setState(restored);
    if (shouldRefreshRestoredImportState(storedImportState)) {
      yield* Effect.promise(() => refreshBooks(storedImportState.parsed));
    }
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (signal.aborted) return;
        ctx.deps.logger.warn("Failed to restore Kindle clipping import", {
          error,
        });
      }),
    ),
  );
}

/** Finishes also after the page closes, so that the books are saved. */
export function refreshRestoredImportEffect(
  ctx: KindleClippingsLandingOperationContext,
  options: { parsed: KindleClippingsParseResult; signal: AbortSignal },
): Effect.Effect<void, unknown> {
  const { parsed, signal } = options;
  return Effect.suspend(() => {
    ctx.setState({ status: "enriching" });
    return enrichImportEffect(ctx, parsed);
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        // A restart takes this state change, so it ends the enriching status.
        if (ctx.getState().parsed === parsed) {
          ctx.setState({ status: "success" });
        }
        if (signal.aborted) return;
        ctx.deps.logger.warn(
          "Failed to refresh restored Kindle clipping book metadata",
          { error },
        );
      }),
    ),
    Effect.uninterruptible,
  );
}
