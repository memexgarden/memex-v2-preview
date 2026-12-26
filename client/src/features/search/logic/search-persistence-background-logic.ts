import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { ErrorHandlingServiceInterface } from "@app/common/features/error-handling/services/types";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type { SearchStorageInterface } from "../storage/search-storage";
import type {
  SearchPersistenceBackgroundEvent,
  SearchPersistenceBackgroundRemoteInterface,
} from "./types";

export interface SearchPersistenceBackgroundState {}

type SearchPersistenceBackgroundDeps = {
  storage: SearchStorageInterface;
  errorHandling: ErrorHandlingServiceInterface;
};

export class SearchPersistenceBackgroundLogic extends LogicWithRPC<
  SearchPersistenceBackgroundDeps,
  SearchPersistenceBackgroundState,
  SearchPersistenceBackgroundEvent,
  SearchPersistenceBackgroundRemoteInterface &
    BackgroundModuleRemoteInterface<SearchPersistenceBackgroundEvent>
> {
  constructor(deps: SearchPersistenceBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  remoteInterface: SearchPersistenceBackgroundRemoteInterface =
    this.createRemoteInterface({
      getGridMaxColumnCount: this.getGridMaxColumnCount,
      setGridMaxColumnCount: this.setGridMaxColumnCount,
      getSelectedContentIds: this.getSelectedContentIds,
      setSelectedContentIds: this.setSelectedContentIds,
      getPendingMobileSharePayload: this.getPendingMobileSharePayload,
      removePendingMobileSharePayload: this.removePendingMobileSharePayload,
      events: this.events,
    });

  protected async onInitialize(): Promise<void> {}

  getGridMaxColumnCount(): Promise<unknown> {
    return this.deps.storage.getGridMaxColumnCount();
  }

  setGridMaxColumnCount(columnCount: number): Promise<void> {
    return this.save("search:save-grid-column-count-failed", () =>
      this.deps.storage.setGridMaxColumnCount(columnCount),
    );
  }

  getSelectedContentIds(): Promise<unknown> {
    return this.deps.storage.getSelectedContentIds();
  }

  setSelectedContentIds(contentIds: string[]): Promise<void> {
    return this.save("search:save-selection-failed", () =>
      this.deps.storage.setSelectedContentIds(contentIds),
    );
  }

  /** Reports a failed save here, because the callers do not wait for it. */
  private save(context: string, write: () => Promise<void>): Promise<void> {
    return runBoundaryEffect(
      Effect.tryPromise({ try: write, catch: (error) => error }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            this.deps.errorHandling.captureError(error, {
              errorClass: "yellow",
              context,
            }),
          ),
        ),
      ),
    );
  }

  async getPendingMobileSharePayload(): Promise<string | null> {
    return this.deps.storage.getPendingMobileSharePayload();
  }

  async removePendingMobileSharePayload(): Promise<void> {
    this.deps.storage.removePendingMobileSharePayload();
  }
}
