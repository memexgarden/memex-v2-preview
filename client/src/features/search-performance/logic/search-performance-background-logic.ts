import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type {
  BackgroundModuleDeps,
  BackgroundModuleRemoteInterface,
} from "@/features/core/live/background-worker/common";
import { isDemoUserId } from "@app/common/features/demo-mode/types";
import type {
  RecentSearchEntry,
  SearchPerformanceEvent,
  SearchPerformanceSummary,
} from "@app/common/features/search-performance/types";
import type {
  SearchPerformanceBackgroundEvent,
  SearchPerformanceBackgroundRemoteInterface,
} from "./types";
import type { PageLifecycleServiceInterface } from "../services/types";

/** A batch is sent this long after the last new record. */
const FLUSH_IDLE_MS = 3_000;
/** A batch is sent at once when this many records wait. */
const FLUSH_QUEUE_LENGTH = 20;
/** The database takes at most this many records per call. */
const MAX_BATCH_LENGTH = 50;

export interface SearchPerformanceBackgroundState {}

type SearchPerformanceBackgroundDeps = BackgroundModuleDeps & {
  pageLifecycle: PageLifecycleServiceInterface;
};

/**
 * Collects the search performance records of the UI and writes them in
 * batches. Telemetry never reaches the user: a failed batch is dropped, not
 * retried, and reported once per distinct error.
 */
export class SearchPerformanceBackgroundLogic extends LogicWithRPC<
  SearchPerformanceBackgroundDeps,
  SearchPerformanceBackgroundState,
  SearchPerformanceBackgroundEvent,
  SearchPerformanceBackgroundRemoteInterface &
    BackgroundModuleRemoteInterface<SearchPerformanceBackgroundEvent>
> {
  private queue: Array<{ userId: string; event: SearchPerformanceEvent }> = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private flushPromise: Promise<void> | null = null;
  private readonly reportedFlushErrors = new Set<string>();

  constructor(deps: SearchPerformanceBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  remoteInterface: SearchPerformanceBackgroundRemoteInterface =
    this.createRemoteInterface({
      recordSearchPerformanceEvent: this.recordSearchPerformanceEvent,
      getMySearchPerformanceSummary: this.getMySearchPerformanceSummary,
      getMyRecentSearches: this.getMyRecentSearches,
      events: this.events,
    });

  protected async onInitialize(): Promise<void> {
    // A closing page does not wait for the flush timer.
    const unsubscribe = this.deps.pageLifecycle.subscribeToPageHide(() => {
      void this.flush();
    });
    if (unsubscribe) {
      this.registerCleanup(unsubscribe);
    }
  }

  protected async onCleanup(): Promise<void> {
    this.clearFlushTimer();
    await this.flushPromise;
    await this.flush();
  }

  async recordSearchPerformanceEvent(
    event: SearchPerformanceEvent,
  ): Promise<void> {
    const signal = this.signal;
    if (signal.aborted) return;
    const user = await this.deps.services.auth.getCurrentUser();
    if (signal.aborted || !user || user.isAnonymous || isDemoUserId(user.uid)) {
      return;
    }

    this.queue.push({ userId: user.uid, event });
    if (this.queue.length >= FLUSH_QUEUE_LENGTH) {
      void this.flush();
      return;
    }
    this.scheduleFlush();
  }

  getMySearchPerformanceSummary(params: {
    days: number;
  }): Promise<SearchPerformanceSummary> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.deps.storage.searchPerformance.getMySearchPerformanceSummary(
          params,
        ),
        signal,
      ),
    );
  }

  getMyRecentSearches(params: {
    limit: number;
    before?: string;
  }): Promise<RecentSearchEntry[]> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.deps.storage.searchPerformance.getMyRecentSearches(params),
        signal,
      ),
    );
  }

  private scheduleFlush(): void {
    this.clearFlushTimer();
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, FLUSH_IDLE_MS);
  }

  private clearFlushTimer(): void {
    if (this.flushTimer != null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }

  /** The running flush also sends what was queued while it runs. */
  private flush(): Promise<void> | null {
    if (this.flushPromise != null || this.queue.length === 0) {
      return this.flushPromise;
    }
    this.clearFlushTimer();
    this.flushPromise = runBoundaryEffect(this.sendQueuedEvents()).finally(
      () => {
        this.flushPromise = null;
        if (this.queue.length > 0 && !this.signal.aborted) {
          this.scheduleFlush();
        }
      },
    );
    return this.flushPromise;
  }

  private sendQueuedEvents(): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      while (this.queue.length > 0) {
        yield* this.sendBatch(this.queue.splice(0, MAX_BATCH_LENGTH));
      }
    });
  }

  private sendBatch(
    batch: Array<{ userId: string; event: SearchPerformanceEvent }>,
  ): Effect.Effect<void> {
    const { services, storage } = this.deps;
    return Effect.gen(function* () {
      const user = yield* cacheRead(() =>
        services.auth.getCurrentUserWithAccessToken(),
      );
      if (!user || user.isAnonymous || isDemoUserId(user.uid)) return;
      const events = batch
        .filter((entry) => entry.userId === user.uid)
        .map((entry) => entry.event);
      if (events.length === 0) return;
      yield* Effect.tryPromise({
        try: () =>
          storage.searchPerformance.recordSearchPerformanceEvents({
            events,
            accessToken: user.accessToken,
          }),
        catch: (error) => error,
      });
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => this.reportFlushFailure(error)),
      ),
    );
  }

  private reportFlushFailure(error: unknown): void {
    const message =
      error instanceof Error
        ? error.message
        : String((error as { message?: unknown } | null)?.message ?? error);
    if (this.reportedFlushErrors.has(message)) {
      return;
    }
    this.reportedFlushErrors.add(message);
    this.deps.services.errorHandling.captureError(error, {
      context: "search-performance:flush-failed",
      errorClass: "yellow",
    });
  }
}
