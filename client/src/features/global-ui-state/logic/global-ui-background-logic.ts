import { Effect } from "effect";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type {
  BackgroundModuleDeps,
  BackgroundModuleRemoteInterface,
} from "@/features/core/live/background-worker/common";
import type { GlobalUIStorageInterface } from "../storage/types";
import type {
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
        Effect.runPromise(storage.setSaveContentBulkImportProgressCache(value)),
      clearSaveContentBulkImportProgressCache: (userId, knownJobIds) =>
        Effect.runPromise(
          storage.clearSaveContentBulkImportProgressCache(userId, knownJobIds),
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
}
