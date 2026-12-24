import { Effect } from "effect";
import type {
  KindleClippingsToolLandingLogicDependencies,
  KindleClippingsToolLandingLogicState,
} from "../ui/kindle-clippings-tool-landing-types";
import type { StoreLastImportStateOverrides } from "./kindle-clippings-landing-state";

/**
 * Saves the import with its start time, also after the page closes. Only an
 * open page goes to the dashboard. `storeLastImportState` reports its own
 * failure.
 */
export function saveAndSearchEffect(options: {
  inputs: Pick<
    KindleClippingsToolLandingLogicDependencies,
    "persistence" | "persistImportState"
  > & { now: () => Date };
  getState: () => KindleClippingsToolLandingLogicState;
  signal: AbortSignal;
  storeLastImportState: (
    overrides: StoreLastImportStateOverrides,
  ) => Effect.Effect<void, unknown>;
  openDashboard: () => void;
  reportError: (error: unknown) => void;
}): Effect.Effect<void, unknown> {
  const { inputs, getState, signal, storeLastImportState } = options;
  const report = Effect.tapError((error: unknown) =>
    Effect.sync(() => options.reportError(error)),
  );
  return Effect.gen(function* () {
    const { persistence, persistImportState } = inputs;
    if (!persistence || persistImportState === false) {
      return yield* Effect.fail(
        new Error("Kindle import storage is unavailable."),
      );
    }
    if (!getState().parsed || !getState().canExport) {
      return yield* Effect.fail(
        new Error("There are no Kindle clippings to save."),
      );
    }
    const manualImportStartedAt = inputs.now().getTime();
    const previousManualImportStartedAt = yield* Effect.tryPromise({
      try: () => persistence.getLastManualImportStartedAt(),
      catch: (error) => error,
    });
    return { manualImportStartedAt, previousManualImportStartedAt };
  }).pipe(
    report,
    Effect.flatMap(storeLastImportState),
    Effect.flatMap(() =>
      Effect.try({
        try: () => {
          if (!signal.aborted) options.openDashboard();
        },
        catch: (error) => error,
      }).pipe(report),
    ),
    Effect.uninterruptible,
  );
}
