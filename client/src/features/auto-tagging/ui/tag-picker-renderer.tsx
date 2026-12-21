import type { ComponentType } from "react";
import type { TagEntity } from "@app/common/features/page-interactions/types";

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
