import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type {
  LastManualImport,
  StoredKindleClippingsImportState,
} from "../storage/types";

export type KindleClippingsToolBackgroundEvent = { type: "nothing" };

export interface KindleClippingsToolBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<KindleClippingsToolBackgroundEvent> {
  getLastSuccessfulParseTime(): Promise<number | null>;
  storeLastSuccessfulParseTime(timestamp: number): Promise<void>;
  getLastImportState(): Promise<StoredKindleClippingsImportState | null>;
  saveLastImportState(
    state: Omit<StoredKindleClippingsImportState, "id">,
  ): Promise<void>;
  deleteLastImportState(): Promise<void>;
  getLastManualImport(userId: string): Promise<LastManualImport | null>;
  saveLastManualImport(
    params: LastManualImport & { userId: string },
  ): Promise<void>;
}
