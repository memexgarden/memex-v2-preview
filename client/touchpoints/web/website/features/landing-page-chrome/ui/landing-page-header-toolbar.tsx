import { Button } from "@/features/core/ui/coss/button";
import { Toolbar, ToolbarButton } from "@/features/core/ui/coss/toolbar";
import type { Dispatch, FC, SetStateAction } from "react";
import { CHANGELOG_URL } from "@/features/core/utils/website/links";
import { ChevronDownIcon } from "@/features/icons/ui";

export const LandingPageHeaderToolbar: FC<{
  goToPricing: () => void;
  setFeatureDropdownButtonElement: (element: HTMLButtonElement | null) => void;
  isFeatureDropdownOpen: boolean;
  setIsFeatureDropdownOpen: Dispatch<SetStateAction<boolean>>;
}> = ({
  goToPricing,
  setFeatureDropdownButtonElement,
  isFeatureDropdownOpen,
  setIsFeatureDropdownOpen,
}) => (
  <Toolbar>
    <ToolbarButton render={<Button variant="ghost" />} onClick={goToPricing}>
      Pricing
    </ToolbarButton>
    <ToolbarButton
      render={<Button variant="ghost" />}
      onClick={() => {
        window.location.href = CHANGELOG_URL;
      }}
    >
      Changelog
    </ToolbarButton>
    <ToolbarButton
      ref={setFeatureDropdownButtonElement}
      render={<Button variant="ghost" />}
      onClick={() => setIsFeatureDropdownOpen((isOpen) => !isOpen)}
      aria-expanded={isFeatureDropdownOpen}
      aria-haspopup="menu"
    >
      Features
      <ChevronDownIcon />
    </ToolbarButton>
  </Toolbar>
);
