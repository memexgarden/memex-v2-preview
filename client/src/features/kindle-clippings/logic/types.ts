import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type { StoredKindleClippingsImportState } from "../storage/types";

export type KindleClippingsToolBackgroundEvent = { type: "nothing" };

export interface KindleClippingsToolBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<KindleClippingsToolBackgroundEvent> {
  getLastSuccessfulParseTime(): Promise<number | null>;
  storeLastSuccessfulParseTime(timestamp: number): Promise<void>;
  getLastImportState(): Promise<StoredKindleClippingsImportState | null>;
  saveLastImportState(
    state: Omit<StoredKindleClippingsImportState, "id">,
  ): Promise<void>;
  deleteLastImportState(): Promise<void>;
  getLastManualImportStartedAt(userId: string): Promise<number | null>;
  saveLastManualImportStartedAt(params: {
    userId: string;
    startedAt: number;
  }): Promise<void>;
}
