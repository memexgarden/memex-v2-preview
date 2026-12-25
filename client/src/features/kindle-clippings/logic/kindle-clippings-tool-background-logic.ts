import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type { KindleClippingsToolStorageInterface } from "../storage/kindle-clippings-tool-storage";
import type {
  KindleClippingsToolBackgroundEvent,
  KindleClippingsToolBackgroundRemoteInterface,
} from "./types";

interface KindleClippingsToolBackgroundDeps extends BackgroundModuleDeps {
  kindleClippingsStorage: KindleClippingsToolStorageInterface;
}

export class KindleClippingsToolBackgroundLogic extends LogicWithRPC<
  KindleClippingsToolBackgroundDeps,
  Record<string, never>,
  KindleClippingsToolBackgroundEvent,
  KindleClippingsToolBackgroundRemoteInterface
> {
  remoteInterface: KindleClippingsToolBackgroundRemoteInterface =
    this.createRemoteInterface({
      getLastSuccessfulParseTime: this.getLastSuccessfulParseTime,
      storeLastSuccessfulParseTime: this.storeLastSuccessfulParseTime,
      getLastImportState: this.getLastImportState,
      saveLastImportState: this.saveLastImportState,
      deleteLastImportState: this.deleteLastImportState,
      getLastManualImportStartedAt: this.getLastManualImportStartedAt,
      saveLastManualImportStartedAt: this.saveLastManualImportStartedAt,
      events: this.events,
    });

  constructor(deps: KindleClippingsToolBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  getLastSuccessfulParseTime(): Promise<number | null> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.deps.kindleClippingsStorage.getLastSuccessfulParseTime(),
        signal,
      ),
    );
  }

  storeLastSuccessfulParseTime(timestamp: number): Promise<void> {
    return this.deps.kindleClippingsStorage.storeLastSuccessfulParseTime(
      timestamp,
    );
  }

  getLastImportState() {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(this.deps.kindleClippingsStorage.getLastImportState(), signal),
    );
  }

  saveLastImportState(
    state: Parameters<
      KindleClippingsToolStorageInterface["saveLastImportState"]
    >[0],
  ) {
    return runBoundaryEffect(
      this.deps.kindleClippingsStorage.saveLastImportState(state),
    );
  }

  deleteLastImportState() {
    return runBoundaryEffect(
      this.deps.kindleClippingsStorage.deleteLastImportState(),
    );
  }

  getLastManualImportStartedAt(userId: string) {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.deps.kindleClippingsStorage.getLastManualImportStartedAt(userId),
        signal,
      ),
    );
  }

  saveLastManualImportStartedAt(params: { userId: string; startedAt: number }) {
    return runBoundaryEffect(
      this.deps.kindleClippingsStorage.saveLastManualImportStartedAt(params),
    );
  }
}
