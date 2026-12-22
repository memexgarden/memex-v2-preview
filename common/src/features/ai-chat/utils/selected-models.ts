import {
  DEFAULT_AI_CHAT_SELECTED_MODEL_IDS,
  type AIChatSelectedModel,
  type AIChatSelectedModelsMode,
} from "../types";

export {
  normalizeAIChatSelectedModelsMode,
  normalizeAIChatFavoriteModelIds,
  normalizeAIChatModelSpeed,
} from "../types";

export interface AIChatSelectedModelsConfig {
  selectedModels: AIChatSelectedModel[];
  selectedModelsMode?: AIChatSelectedModelsMode;
}

export function getEffectiveAIChatSelectedModels(
  config: AIChatSelectedModelsConfig,
): AIChatSelectedModel[] {
  return config.selectedModelsMode === "custom"
    ? config.selectedModels
    : DEFAULT_AI_CHAT_SELECTED_MODEL_IDS.map((id) => ({ id }));
}
