import type { RefObject } from "react";
import { TagPicker } from "@/features/core/live/ui/ui-capabilities";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SidebarLogicDependencies } from "./logic-state";
import type { Mode, SidebarLogic } from "./sidebar-logic";

export const SidebarTagPicker = ({
  tagPickerProps,
  contentIds,
  contentEntityId,
  targetElement,
  mode,
  ribbonRef,
  logic,
  globalLogic,
}: {
  tagPickerProps: object;
  contentIds: ContentEntity["id"][];
  contentEntityId: ContentEntity["id"] | undefined;
  targetElement: HTMLElement | null;
  mode: Mode;
  ribbonRef: RefObject<HTMLDivElement | null>;
  logic: SidebarLogic;
  globalLogic: SidebarLogicDependencies["globalLogic"];
}) => (
  <TagPicker
    {...tagPickerProps}
    contentIds={contentIds}
    targetRef={targetElement}
    onEscape={() =>
      // Keep the ribbon when the picker closes because
      // another ribbon button was pressed, so that
      // button's click still lands.
      logic.closeTagPicker({
        keepRibbonOpen: ribbonRef.current?.matches(":hover") === true,
      })
    }
    placement={mode === "sidebar" ? "left-start" : "bottom-start"}
    onSelect={(tag) =>
      globalLogic.plugins.tags.addTagForContentEntity({
        contentId: contentEntityId as ContentEntity["id"],
        tagId: tag.id,
      })
    }
  />
);
