import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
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
    return this.deps.kindleClippingsStorage.getLastSuccessfulParseTime();
  }

  storeLastSuccessfulParseTime(timestamp: number): Promise<void> {
    return this.deps.kindleClippingsStorage.storeLastSuccessfulParseTime(
      timestamp,
    );
  }

  getLastImportState() {
    return this.deps.kindleClippingsStorage.getLastImportState();
  }

  saveLastImportState(
    state: Parameters<
      KindleClippingsToolStorageInterface["saveLastImportState"]
    >[0],
  ) {
    return this.deps.kindleClippingsStorage.saveLastImportState(state);
  }

  deleteLastImportState() {
    return this.deps.kindleClippingsStorage.deleteLastImportState();
  }

  getLastManualImportStartedAt() {
    return this.deps.kindleClippingsStorage.getLastManualImportStartedAt();
  }

  saveLastManualImportStartedAt(startedAt: number) {
    return this.deps.kindleClippingsStorage.saveLastManualImportStartedAt(
      startedAt,
    );
  }
}
