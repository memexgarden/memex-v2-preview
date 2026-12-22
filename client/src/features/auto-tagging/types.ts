import type { ComponentType } from "@/features/core/logic/react-types";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type {
  AutoTaggingRuleEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";

export interface AutoTaggingGlobalLogicPluginState {
  loadState: TaskState;
  loadError: string | null;
  rulesById: Record<string, AutoTaggingRuleEntity>;
}

/** The tag picker that the host gives to the auto tagging overlay. */
export type AutoTaggingTagPickerRenderer = ComponentType<{
  displayContext: "searchFilters";
  noPopout: true;
  autoFocusSearch: true;
  allowAutoTagRuleActions: false;
  surfacePadding: string;
  selectedTagIds: string[];
  tagEntities: Record<string, TagEntity>;
  onSelect: (tag: TagEntity) => void;
  onEscape: () => void;
}>;

export interface AutoTaggingManagerOverlayProps {
  isOpen: boolean;
  inline?: boolean;
  initialCreateRule?: boolean;
  initialRuleId?: string | null;
  initialAddTagId?: string | null;
  renderAsBottomSheet?: boolean;
  portalContainer?: Element | DocumentFragment;
  renderTagPicker: AutoTaggingTagPickerRenderer;
  onClose: () => void;
}
