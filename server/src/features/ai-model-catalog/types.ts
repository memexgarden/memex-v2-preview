import type { Effect } from "effect";
import type { AiIqCatalog } from "@app/common/features/ai-runtime/types";

export interface AiIqServiceInterface {
  listModels(signal?: AbortSignal): Promise<AiIqCatalog>;
}

/** Only the workers may write the shared catalogs, so they do the refresh. */
export interface ModelCatalogWorkerServiceInterface {
  /** Ends when the workers have stored the new catalogs. */
  refresh(params: { userId: string }): Effect.Effect<void, unknown>;
}

export interface AIModelCatalogLogicInterface {
  /**
   * Has the workers refresh the shared OpenRouter and AI IQ catalogs, when the
   * user or the instance has an OpenRouter key. Without a key nothing happens.
   */
  requestRefresh(params: {
    userId: string;
    /** True fills catalogs that a new installation does not have yet. */
    onlyIfMissing: boolean;
  }): Effect.Effect<{ refreshed: boolean }, unknown>;
  /** Reads both catalogs from their sources and stores them. Workers only. */
  refreshCatalogs(params: {
    /** Whose OpenRouter key to use when the instance has none. */
    userId: string;
    refreshedAt: string;
  }): Effect.Effect<
    { updatedModelCount: number; refreshedAt: string },
    unknown
  >;
}
