import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
} from "@/features/core/ui/components/responsive-menu";
import type { useResponsiveOverlay } from "@/features/core/ui/components/responsive-menu/surface";
import {
  OPENROUTER_MODEL_SORT_OPTIONS,
  type OpenRouterModelSort,
} from "./ai-chat-model-selector-dropdown-logic";

/** The menu that orders the OpenRouter models. */
export const ModelPickerSortMenu = ({
  overlay,
  anchor,
  value,
  onValueChange,
}: {
  overlay: ReturnType<typeof useResponsiveOverlay>;
  anchor: HTMLElement | null;
  value: OpenRouterModelSort | null;
  onValueChange: (value: unknown) => void;
}) => (
  <Menu {...overlay.rootProps} modal={false}>
    <MenuPopup
      anchor={anchor}
      {...overlay.positionProps}
      portalProps={overlay.portalProps}
      {...overlay.popupProps}
      {...overlay.focusProps}
      {...overlay.menuPopupProps}
      aria-label="Sort models"
      className="w-max"
    >
      <MenuRadioGroup value={value ?? ""} onValueChange={onValueChange}>
        {OPENROUTER_MODEL_SORT_OPTIONS.map((option) => (
          <MenuRadioItem key={option.value} value={option.value}>
            {option.label}
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </MenuPopup>
  </Menu>
);
