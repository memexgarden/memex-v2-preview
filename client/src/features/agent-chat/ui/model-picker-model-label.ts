import type { AIChatSelectedModel } from "@app/common/features/ai-chat/types";
import { formatAIChatModelNameWithoutProviderPrefix } from "../utils/model-provider-display";

export const getSelectedModelDisplayName = (
  model: AIChatSelectedModel,
): string => model.name?.trim() || model.id;

export const getSelectedModelDisplayLabel = (
  model: AIChatSelectedModel,
): string =>
  formatAIChatModelNameWithoutProviderPrefix(
    getSelectedModelDisplayName(model),
  );
