import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { AIChatLogic } from "./ai-chat-logic";
import type {
  AIChatState,
  AIChatViewSourceSnapshot,
} from "./ai-chat-logic-types";
import { preloadThreadTimeline } from "./timeline/thread-timeline-loader";
import {
  getFavoriteModelIdsFor,
  getModelPickerProvidersFor,
  getModelPickerModelsFor,
} from "../utils/ai-chat-model-picker";

export const AgentChatPromptTemplates = ({
  logic,
  state,
  viewSource,
}: {
  logic: AIChatLogic;
  state: Readonly<AIChatState>;
  viewSource: AIChatViewSourceSnapshot;
}) => {
  const context = useUIContext();
  const { PromptTemplates } = context.uiCapabilities.promptTemplates;
  return (
    <PromptTemplates
      onTemplateSelect={(template) => {
        preloadThreadTimeline(context.bgModules.errorHandling);
        void logic.applyPromptTemplate(template);
      }}
      modelPicker={{
        providers: getModelPickerProvidersFor(viewSource),
        modelsByProvider: getModelPickerModelsFor(viewSource),
        favoriteModelIds: getFavoriteModelIdsFor(viewSource),
        onToggleFavoriteModel: (value) =>
          void logic.modelSelection.toggleFavoriteModel(value),
        onOpen: () => void logic.modelSelection.loadSelectedModelMetadata(),
        onRefreshModels: logic.modelSelection.refreshSelectedModelMetadata,
        isRefreshingModels:
          state.providerRuntimeModelsLoadState === "running" ||
          state.availableModelsLoadState === "running",
        modelLoadError:
          state.modelPreferenceError ??
          state.providerRuntimeModelsLoadError ??
          state.availableModelsLoadError,
        onReconnectProvider: logic.modelSelection.requestProviderReconnectFor,
      }}
    />
  );
};
