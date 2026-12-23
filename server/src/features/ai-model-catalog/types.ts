import type { Effect } from "effect";

/** Only the workers may write the shared OpenRouter model list, so they do the refresh. */
export interface ModelCatalogWorkerServiceInterface {
  /** Ends when the workers have stored the new list. */
  refresh(params: { userId: string }): Effect.Effect<void, unknown>;
}

export interface AIModelCatalogLogicInterface {
  /**
   * Has the workers refresh the shared OpenRouter model list, when the user
   * or the instance has an OpenRouter key. Without a key nothing happens.
   */
  requestRefresh(params: {
    userId: string;
    /** True fills the list only while a new installation has none. */
    onlyIfMissing: boolean;
  }): Effect.Effect<{ refreshed: boolean }, unknown>;
  /** Reads the models from OpenRouter and stores them. Workers only. */
  refreshOpenRouterModels(params: {
    /** Whose OpenRouter key to use when the instance has none. */
    userId: string;
    refreshedAt: string;
  }): Effect.Effect<
    { updatedModelCount: number; refreshedAt: string },
    unknown
  >;
}
