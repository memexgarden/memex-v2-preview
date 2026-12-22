import { useOverlay } from "@/features/core/ui/components/overlay";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { FC } from "react";
import { TagPickerPillList } from "@/features/core/ui/components/tag-picker-pill-list";
import { useLogic } from "@/features/core/logic/use-logic";
import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import { TagSelectorLogic } from "./logic";
import type { AutoTaggingTagPickerRenderer } from "./tag-picker-renderer";
import { PlusIcon } from "@/features/icons";

type TagSelectorProps = {
  tags: TagEntity[];
  selectedTagIds: string[];
  triggerLabel: string;
  onSelectTag: (tag: TagEntity) => void;
  onRemoveTag: (tagId: string) => void;
  renderTagPicker: AutoTaggingTagPickerRenderer;
  vertical?: boolean;
};

export const TagSelector: FC<TagSelectorProps> = ({
  tags,
  selectedTagIds,
  triggerLabel,
  onSelectTag,
  onRemoveTag,
  renderTagPicker: TagPickerRenderer,
  vertical = false,
}) => {
  const logicInputs1 = { onRemoveTag };
  const { logic, state } = useLogic({
    LogicClass: TagSelectorLogic,
    deps: {},
    inputs: logicInputs1,
  });
  const selectedTags = selectedTagIds
    .map((tagId) => tags.find((tag) => tag.id === tagId))
    .filter((tag): tag is TagEntity => tag != null);

  const popoverOverlay1 = useOverlay({
    kind: "popover",
    isOpen: Boolean(state.isPickerOpen && state.pickerTarget),
    onClose: logic.closePicker,
    targetRef: state.pickerTarget,
    placement: "bottom-start",
  });
  return (
    <div
      data-feature-part={"TagSelectorRoot"}
      className={cn(
        "min-w-0 flex flex-col gap-2",
        vertical ? cn("", "", "", "") : cn(),
      )}
    >
      <TagPickerPillList
        tags={selectedTags}
        triggerLabel={triggerLabel}
        triggerIcon={PlusIcon}
        showTrigger
        triggerPosition="start"
        hoveringTagId={state.hoveringTagId}
        onTagMouseEnter={logic.setHoveringTagId}
        onTagMouseLeave={logic.clearHoveringTagId}
        onTagClick={(tagId, event) =>
          logic.togglePickerFromTag(tagId, {
            currentTarget: event.currentTarget as HTMLElement,
          })
        }
        onTagRemoveClick={logic.removeTagFromPicker}
        onTriggerClick={logic.togglePickerFromTrigger}
      />
      {state.isPickerOpen && state.pickerTarget ? (
        <Popover {...popoverOverlay1.rootProps} modal={false}>
          <PopoverPopup
            anchor={state.pickerTarget ?? undefined}
            {...popoverOverlay1.positionProps}
            portalProps={popoverOverlay1.portalProps}
            {...popoverOverlay1.popupProps}
            {...popoverOverlay1.focusProps}
            className="w-70 overflow-hidden"
          >
            <TagPickerRenderer
              displayContext="searchFilters"
              noPopout
              autoFocusSearch
              allowAutoTagRuleActions={false}
              surfacePadding="8px"
              selectedTagIds={selectedTagIds}
              tagEntities={Object.fromEntries(tags.map((tag) => [tag.id, tag]))}
              onSelect={onSelectTag}
              onEscape={logic.closePicker}
            />
          </PopoverPopup>
        </Popover>
      ) : null}
    </div>
  );
};
