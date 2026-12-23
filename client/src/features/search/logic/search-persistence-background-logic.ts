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

  remoteInterface: SearchPersistenceBackgroundRemoteInterface = {
    getGridMaxColumnCount: this.getGridMaxColumnCount.bind(this),
    setGridMaxColumnCount: this.setGridMaxColumnCount.bind(this),
    getSelectedContentIds: this.getSelectedContentIds.bind(this),
    setSelectedContentIds: this.setSelectedContentIds.bind(this),
    getPendingMobileSharePayload: this.getPendingMobileSharePayload.bind(this),
    removePendingMobileSharePayload:
      this.removePendingMobileSharePayload.bind(this),
    events: this.events,
  };

  protected async onInitialize(): Promise<void> {}

  getGridMaxColumnCount(): Promise<unknown> {
    return this.deps.storage.getGridMaxColumnCount();
  }

  setGridMaxColumnCount(columnCount: number): Promise<void> {
    return this.deps.storage.setGridMaxColumnCount(columnCount);
  }

  getSelectedContentIds(): Promise<unknown> {
    return this.deps.storage.getSelectedContentIds();
  }

  setSelectedContentIds(contentIds: string[]): Promise<void> {
    return this.deps.storage.setSelectedContentIds(contentIds);
  }

  async getPendingMobileSharePayload(): Promise<string | null> {
    return this.deps.storage.getPendingMobileSharePayload();
  }

  async removePendingMobileSharePayload(): Promise<void> {
    this.deps.storage.removePendingMobileSharePayload();
  }
}
