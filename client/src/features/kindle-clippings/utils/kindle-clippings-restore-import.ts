import { Effect } from "effect";
import type { KindleClippingsParseResult } from "@app/common/features/kindle-clippings/types";
import { withRpcSignal } from "@/features/web-extension-rpc/utils/with-rpc-signal";
import type { KindleClippingsToolLandingLogicDependencies } from "../ui/kindle-clippings-tool-landing-types";
import { getDateFilterFromPresetOptions } from "./kindle-clippings-date-filter";
import {
  enrichImportEffect,
  type EnrichmentOptions,
} from "./kindle-clippings-enrichment-toggle";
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
    /** Gets the restored import when its books need a new search. */
    onStaleBooks: (parsed: KindleClippingsParseResult) => void;
    signal: AbortSignal;
  },
): Effect.Effect<void, unknown> {
  const { persistence, onStaleBooks, signal } = options;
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
      onStaleBooks(storedImportState.parsed);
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

/**
 * Saves nothing after the page closes: no user asked for this refresh, and
 * another page can have a newer import by then.
 */
export function refreshRestoredImportEffect(
  ctx: KindleClippingsLandingOperationContext,
  options: EnrichmentOptions & { signal: AbortSignal },
): Effect.Effect<void, unknown> {
  const { parsed, save, signal } = options;
  return enrichImportEffect(ctx, {
    parsed,
    save: (changes) => (signal.aborted ? Effect.void : save(changes)),
    onEnrichmentError: (error) =>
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
  }).pipe(Effect.uninterruptible);
}
