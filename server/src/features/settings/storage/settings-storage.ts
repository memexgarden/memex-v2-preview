import type { UserSettings } from "@app/common/features/users/types";
import { DEFAULT_AI_CHAT_SELECTED_MODEL_IDS } from "@app/common/features/ai-chat/types";
import type { BackendDatabaseClient } from "~/features/core/database/database";
import { withReadSignal } from "~/features/core/storage/backend-read-query";

export class SettingsStorage {
  constructor(private readonly deps: { db: BackendDatabaseClient }) {}

  async getOpenRouterShortlistDetails(
    config: UserSettings["aiChat"]["config"],
    signal?: AbortSignal,
  ) {
    const { data, error } = await withReadSignal(
      this.deps.db.rpc("memex_get_openrouter_shortlist_details", {
        p_ai_chat: {
          selectedModels: config.selectedModels.map(({ id }) => ({
            id,
          })),
          selectedModelsMode: config.selectedModelsMode,
        },
        p_default_model_ids: DEFAULT_AI_CHAT_SELECTED_MODEL_IDS,
      }),
      signal,
    );
    if (error) throw error;
    return data;
  }
}
