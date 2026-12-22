import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/features/core/ui/coss/toggle-group";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { CheckIcon } from "@/features/icons/ui";
import {
  AI_THINKING_LEVEL_LABELS,
  type AIThinkingLevel,
} from "@app/common/features/prompt-templates/storage/types";
import type {
  AIChatModelPickerView,
  AIChatModelSelectorDropdownLogic,
} from "./ai-chat-model-selector-dropdown-logic";
import { getSelectedModelDisplayLabel } from "./model-picker-model-label";

export const ModelPickerReasoningPanel = (props: {
  view: AIChatModelPickerView;
  logic: AIChatModelSelectorDropdownLogic;
  selectedThinkingLevel: AIThinkingLevel | undefined;
  shouldRenderAsMobileSheet: boolean;
}) => {
  const { view, logic, shouldRenderAsMobileSheet } = props;
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1 p-2",
        shouldRenderAsMobileSheet ? "w-full" : "w-48 shrink-0",
      )}
    >
      <div className="flex min-w-0 items-center justify-between gap-2 px-2 py-1 text-sm">
        <span className="text-muted-foreground">Reasoning</span>
        {view.selectedModel ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {getSelectedModelDisplayLabel(view.selectedModel)}
          </span>
        ) : null}
      </div>
      {view.thinkingLevels.length > 0 ? (
        <ToggleGroup
          aria-label="Reasoning level"
          size="sm"
          orientation={shouldRenderAsMobileSheet ? "horizontal" : "vertical"}
          value={[props.selectedThinkingLevel ?? "auto"]}
          onValueChange={logic.selectThinkingLevel}
          className={
            shouldRenderAsMobileSheet ? "flex-wrap" : "w-full flex-col"
          }
        >
          {view.thinkingLevels.map((level) => (
            <ToggleGroupItem
              key={level}
              value={level}
              className={cn(
                !shouldRenderAsMobileSheet && "w-full justify-between",
              )}
            >
              {AI_THINKING_LEVEL_LABELS[level]}
              {!shouldRenderAsMobileSheet &&
              (props.selectedThinkingLevel ?? "auto") === level ? (
                <CheckIcon aria-hidden />
              ) : null}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : (
        <span className="px-2 py-1 text-sm text-muted-foreground">
          This model has no reasoning levels.
        </span>
      )}
    </div>
  );
};
