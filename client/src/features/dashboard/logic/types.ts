import type { BackgroundModuleRemoteInterface } from "@/features/core/live/background-worker/common";
import type { DashboardStateCachePatch } from "../utils/state-cache";
import type { SearchBackgroundContentInput } from "@/features/search/logic/types";

export type DashboardBackgroundEvent = { type: "nothing" };

export interface DashboardBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<DashboardBackgroundEvent> {
  /** `pageUserId` is the account that the page shows. */
  persistStateCachePatch(
    patch: DashboardStateCachePatch,
    pageUserId: string | undefined,
  ): Promise<void>;
  /** Saves the search request the boot script sends again; null clears it. */
  persistBootSearchParams(
    params: SearchBackgroundContentInput | null,
    pageUserId: string | undefined,
  ): Promise<void>;
  getPersistedValue(key: string): Promise<unknown>;
  setPersistedValue(key: string, value: unknown): Promise<void>;
  removePersistedValue(key: string): Promise<void>;
}
