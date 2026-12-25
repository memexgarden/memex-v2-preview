import { Effect } from "effect";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type {
  BackgroundModuleDeps,
  BackgroundModuleRemoteInterface,
} from "@/features/core/live/background-worker/common";
import type { GlobalUIStorageInterface } from "../storage/types";
import { isSaveContentBulkImportItemTerminal } from "../utils/bulk-import-progress-cache";
import type {
  BulkImportProgressUpdate,
  GlobalUIBackgroundEvent,
  GlobalUIBackgroundRemoteInterface,
} from "./types";
type GlobalUIBackgroundDeps = BackgroundModuleDeps & {
  globalUIStorage: GlobalUIStorageInterface;
};

export interface GlobalUIBackgroundState {}

export class GlobalUIBackgroundLogic extends LogicWithRPC<
  GlobalUIBackgroundDeps,
  GlobalUIBackgroundState,
  GlobalUIBackgroundEvent,
  GlobalUIBackgroundRemoteInterface &
    BackgroundModuleRemoteInterface<GlobalUIBackgroundEvent>
> {
  constructor(deps: GlobalUIBackgroundDeps) {
    super({ deps, initialState: {} });
    const storage = this.deps.globalUIStorage;
    this.remoteInterface = {
      getSaveContentBulkImportProgressCache: (userId) =>
        this.withRpcReadSignal((signal) =>
          runRpcRead(
            storage.getSaveContentBulkImportProgressCache(userId),
            signal,
          ),
        ),
      // A submitted write finishes when the page that sent it closes.
      setSaveContentBulkImportProgressCache: (value) =>
        Effect.runPromise(this.storeBulkImportProgress(value)),
      clearSaveContentBulkImportProgressCache: (userId, knownJobIds) =>
        Effect.runPromise(
          knownJobIds
            ? storage.updateSaveContentBulkImportProgressCache(
                userId,
                (stored) =>
                  stored.filter((job) => !knownJobIds.includes(job.id)),
              )
            : storage.clearSaveContentBulkImportProgressCache(userId),
        ),
      getAskAiDebugPreference: storage.getAskAiDebugPreference.bind(storage),
      getUnsavedAnnotationSaves:
        storage.getUnsavedAnnotationSaves.bind(storage),
      setUnsavedAnnotationSaves: (value) =>
        Effect.runPromise(storage.setUnsavedAnnotationSaves(value)),
      clearUnsavedAnnotationSaves:
        storage.clearUnsavedAnnotationSaves.bind(storage),
      events: this.events,
    };
  }

  remoteInterface: GlobalUIBackgroundRemoteInterface;

  private storeBulkImportProgress({
    change,
    jobs,
    userId,
  }: BulkImportProgressUpdate): Effect.Effect<void, unknown> {
    return this.deps.globalUIStorage.updateSaveContentBulkImportProgressCache(
      userId,
      (stored) => {
        if ("knownJobIds" in change) {
          const known = new Set(change.knownJobIds);
          const isStored = new Set([
            ...change.newJobIds,
            ...stored.map((job) => job.id),
          ]);
          return [
            ...jobs.filter((job) => isStored.has(job.id)),
            ...stored.filter((job) => !known.has(job.id)),
          ];
        }
        const fetched = new Set(change.fetchedRequestIds);
        return stored
          .map((job) => ({
            ...job,
            items: job.items.map((item) =>
              fetched.has(item.processingRequestId)
                ? { ...item, entityFetched: true }
                : item,
            ),
          }))
          .filter(
            (job) => !job.items.every(isSaveContentBulkImportItemTerminal),
          );
      },
    );
  }
}
