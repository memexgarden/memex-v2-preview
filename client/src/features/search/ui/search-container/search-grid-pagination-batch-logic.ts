import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { LogicStateStore } from "@app/common/features/core/logic/use-logic-state";
import type { ExtDependencies } from "@/features/core/live/types";
import {
  getLoadedGridCardHeightModel,
  loadGridCardHeightModel,
} from "./prepaint-text-height";
import { runSearch } from "./run-search";
import type { SearchResultsGridPaginationBatch } from "./search-result-types";

type SearchGridPaginationBatchInputs = {
  detectedBatch: SearchResultsGridPaginationBatch | null;
  activeBatch: SearchResultsGridPaginationBatch | null;
  shouldHoldActiveBatch: boolean;
  resultVirtualListItemKeys: string[];
  isGrid: boolean;
  layoutKey: string;
  warmUpcomingGridHeights: () => void;
};

const IDLE_WARM_TIMEOUT_MS = 300;

interface SearchGridPaginationBatchDependencies {
  /** The batch that the pane holds back now. */
  pane: Pick<
    LogicStateStore<{
      gridPaginationPendingResultBatch: SearchResultsGridPaginationBatch | null;
    }>,
    "state"
  >;
  setPendingBatch: (batch: SearchResultsGridPaginationBatch | null) => void;
  errorHandling?: ExtDependencies["bgModules"]["errorHandling"];
  initialInputs: SearchGridPaginationBatchInputs;
}

/**
 * Remembers the batch of grid results that a load-more appended, so the pane
 * can hold it back only when items still require DOM measurement. Also
 * preloads the lightweight card height model chunk on boot and warms pretext
 * caches for upcoming items while the main thread is idle.
 */
export class SearchGridPaginationBatchLogic extends Logic<
  SearchGridPaginationBatchDependencies,
  {
    isHeightModelReady: boolean;
  }
> {
  private cancelPendingIdleWarm: (() => void) | null = null;

  constructor(deps: SearchGridPaginationBatchDependencies) {
    super({
      deps,
      initialState: {
        isHeightModelReady: getLoadedGridCardHeightModel() != null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.trackDetectedBatch();
    this.releaseActiveBatch();
    if (this.state.isHeightModelReady) {
      this.scheduleIdleHeightWarm();
      return;
    }
    const { signal } = this;
    await runSearch(this.loadHeightModel(signal), signal, undefined);
  }

  private loadHeightModel(signal: AbortSignal): Effect.Effect<void, unknown> {
    return Effect.tryPromise({
      try: () => loadGridCardHeightModel(),
      catch: (error) => error,
    }).pipe(
      Effect.flatMap(() =>
        Effect.try({
          try: () => {
            if (signal.aborted) return;
            this.setState({ isHeightModelReady: true });
            this.scheduleIdleHeightWarm();
          },
          catch: (error) => error,
        }),
      ),
      Effect.catch((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          this.deps.errorHandling?.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "search-results:load-grid-card-height-model",
              errorClass: "yellow",
            },
          });
        }),
      ),
    );
  }

  protected onInputsChange(previous: SearchGridPaginationBatchInputs): void {
    this.trackDetectedBatch();
    const {
      activeBatch,
      shouldHoldActiveBatch,
      isGrid,
      layoutKey,
      resultVirtualListItemKeys,
    } = this.currentInputs;
    if (
      previous.activeBatch?.batchKey !== activeBatch?.batchKey ||
      previous.activeBatch?.startIndex !== activeBatch?.startIndex ||
      previous.shouldHoldActiveBatch !== shouldHoldActiveBatch
    ) {
      this.releaseActiveBatch();
    }
    if (
      this.state.isHeightModelReady &&
      isGrid &&
      (previous.layoutKey !== layoutKey ||
        previous.isGrid !== isGrid ||
        previous.resultVirtualListItemKeys.length !==
          resultVirtualListItemKeys.length)
    ) {
      this.scheduleIdleHeightWarm();
    }
  }

  protected async onCleanup(): Promise<void> {
    this.clearPendingIdleWarm();
  }

  private clearPendingIdleWarm(): void {
    this.cancelPendingIdleWarm?.();
    this.cancelPendingIdleWarm = null;
  }

  private scheduleIdleHeightWarm(): void {
    this.clearPendingIdleWarm();
    if (!this.currentInputs.isGrid || typeof window === "undefined") {
      return;
    }
    const run = () => {
      this.cancelPendingIdleWarm = null;
      if (this.signal.aborted || !this.currentInputs.isGrid) {
        return;
      }
      this.currentInputs.warmUpcomingGridHeights();
    };
    if (typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(run, {
        timeout: IDLE_WARM_TIMEOUT_MS,
      });
      this.cancelPendingIdleWarm = () => window.cancelIdleCallback(handle);
      return;
    }
    const timeoutId = window.setTimeout(run, 100);
    this.cancelPendingIdleWarm = () => window.clearTimeout(timeoutId);
  }

  private get pendingBatch(): SearchResultsGridPaginationBatch | null {
    return this.deps.pane.state.gridPaginationPendingResultBatch;
  }

  private doesBatchMatchResults(
    batch: SearchResultsGridPaginationBatch,
  ): boolean {
    const keys = this.currentInputs.resultVirtualListItemKeys;
    return batch.itemKeys.every(
      (key, index) => keys[batch.startIndex + index] === key,
    );
  }

  /** Keeps a newly detected batch only while items still need offscreen measurement, and forgets one that no longer matches. */
  private trackDetectedBatch(): void {
    const { detectedBatch, shouldHoldActiveBatch } = this.currentInputs;
    const current = this.pendingBatch;
    if (detectedBatch != null) {
      if (!shouldHoldActiveBatch) {
        if (current != null) {
          this.deps.setPendingBatch(null);
        }
        return;
      }
      if (
        current?.batchKey === detectedBatch.batchKey &&
        current.startIndex === detectedBatch.startIndex
      ) {
        return;
      }
      this.deps.setPendingBatch(detectedBatch);
      return;
    }
    if (current == null || this.doesBatchMatchResults(current)) {
      return;
    }
    this.deps.setPendingBatch(null);
  }

  private releaseActiveBatch(): void {
    const { activeBatch, shouldHoldActiveBatch } = this.currentInputs;
    if (activeBatch == null || shouldHoldActiveBatch) {
      return;
    }
    const current = this.pendingBatch;
    if (
      current?.batchKey === activeBatch.batchKey &&
      current.startIndex === activeBatch.startIndex
    ) {
      this.deps.setPendingBatch(null);
    }
  }
}
