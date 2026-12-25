import { Button } from "@/features/core/ui/coss/button";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { ResolvedImage } from "@/features/image-support/ui/resolved-image";
import { ChevronDownIcon } from "@/features/icons/ui";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { formatAIChatModelNameWithoutProviderPrefix } from "../types";
import type {
  AIChatComposerLogic,
  AIChatComposerState,
} from "./ai-chat-composer-logic";
import type { AIChatInputProps } from "./ai-chat-input-props";
import { AIChatModelSelectorDropdown } from "./model-controls";
import { isThemeAwareAIModelProviderIcon } from "./model-provider-icon";
import { getAIModelProviderIcon } from "./model-provider-icons";

const MODEL_SELECTOR_ADD_MODELS_VALUE = "__add_models__";

export const AIChatInputModelSelector = ({
  props,
  composerLogic,
  composerState,
  isModelDropdownOpen,
}: {
  props: AIChatInputProps;
  composerLogic: AIChatComposerLogic;
  composerState: AIChatComposerState;
  isModelDropdownOpen: boolean;
}) => {
  const context = useUIContext();
  const selectedModelValue = props.selectedModelValue;
  const selectedModelOptions = props.selectedModels.map((model) => ({
    label: model.name,
    value: model.id,
  }));
  const modelOptions = props.providerNativeModelSelector
    ? selectedModelOptions
    : [
        ...selectedModelOptions,
        {
          label: "Add models",
          value: MODEL_SELECTOR_ADD_MODELS_VALUE,
        },
      ];
  const selectedModelLabel =
    modelOptions.find((option) => String(option.value) === selectedModelValue)
      ?.label ??
    (props.availableModelsError ? "Models unavailable" : "Loading model...");
  const selectedModel = props.selectedModels.find(
    (model) => model.id === selectedModelValue,
  );
  const selectedModelProviderIcon = selectedModel
    ? getAIModelProviderIcon(selectedModel)
    : undefined;
  const selectedModelDisplayLabel =
    formatAIChatModelNameWithoutProviderPrefix(selectedModelLabel);
  const effectiveHasOpenRouterKey =
    props.openRouterKeyMutationResult === "removed"
      ? false
      : props.openRouterKeyMutationResult === "saved"
        ? props.openRouterKeyOptimisticStatus?.valid === true ||
          props.openRouterKeyStatus?.valid === true
        : props.hasOpenRouterKey;

  const modelSelectorContent = (
    <>
      {selectedModelProviderIcon ? (
        <ResolvedImage
          src={context.services?.icons?.getIconURL?.(selectedModelProviderIcon)}
          className={cn(
            "w-4 h-4 flex-none basis-4 mr-1 object-contain pointer-events-none",
            isThemeAwareAIModelProviderIcon(selectedModelProviderIcon) &&
              "dark:invert",
          )}
          data-theme-aware={
            isThemeAwareAIModelProviderIcon(selectedModelProviderIcon)
              ? "true"
              : undefined
          }
          alt={""}
          aria-hidden={"true"}
        />
      ) : null}
      <span
        className={
          "block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap pointer-events-none"
        }
      >
        {selectedModelDisplayLabel}
      </span>
    </>
  );

  return (
    <div className={"flex min-w-0 items-center"}>
      <Button
        aria-pressed={undefined}
        data-testid={"model-selector-trigger"}
        aria-haspopup={"dialog"}
        aria-expanded={isModelDropdownOpen}
        aria-label={selectedModelLabel}
        disabled={props.readOnly || props.modelSelectionEnabled === false}
        onClick={() =>
          props.logic.composer.toggleComposerModelDropdown(props.editorId)
        }
        ref={(element) => composerLogic.setModelSelectorButtonElement(element)}
        variant="ghost"
        type={"button"}
        size="sm"
        className="min-w-0 max-w-48 shrink"
      >
        {modelSelectorContent}
        <ChevronDownIcon className="size-3" />
      </Button>
      {!props.readOnly &&
        props.modelSelectionEnabled !== false &&
        isModelDropdownOpen && (
          <AIChatModelSelectorDropdown
            targetRef={composerState.modelSelectorButtonElement}
            onClose={() =>
              props.logic.composer.setComposerModelDropdownOpen(
                props.editorId,
                false,
              )
            }
            providers={props.modelPickerProviders ?? []}
            modelsByProvider={props.modelPickerModels ?? {}}
            selectedModelValue={props.selectedModelValue}
            onSelectedModelChange={props.onSelectedModelChange}
            favoriteModelIds={props.favoriteModelIds}
            onToggleFavoriteModel={props.onToggleFavoriteModel}
            selectedThinkingLevel={props.selectedThinkingLevel}
            onSelectedThinkingLevelChange={props.onSelectedThinkingLevelChange}
            selectedSpeed={props.selectedSpeed}
            onSelectedSpeedChange={props.onSelectedSpeedChange}
            onRefreshModels={props.onRefreshModels}
            isRefreshingModels={props.isRefreshingModels}
            modelLoadError={
              props.modelPreferenceError ?? props.availableModelsError
            }
            onReconnectProvider={props.onReconnectProvider}
            onRequestModelAccessSetup={props.onRequestModelAccessSetup}
            openRouterKey={{
              hasKey: effectiveHasOpenRouterKey,
              draft: props.openRouterKeyDraft,
              isSaving: props.isSavingOpenRouterKey === true,
              error:
                props.openRouterKeySaveError ??
                (props.openRouterKeyMutationResult !== "removed" &&
                props.openRouterKeyStatus?.valid === false
                  ? (props.openRouterKeyStatus.errorMessage ??
                    "Your saved OpenRouter key is invalid.")
                  : null),
              onDraftChange: props.onOpenRouterKeyDraftChange,
              onSave: props.onSaveOpenRouterKey,
            }}
            placement={"top-end"}
            offset={8}
          />
        )}
    </div>
  );
};
