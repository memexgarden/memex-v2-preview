import { Popover, PopoverPopup } from "@/features/core/ui/coss/popover";
import { Button } from "@/features/core/ui/coss/button";
import { LazyTooltip } from "@/features/core/ui/components/lazy-tooltip";
import type { useOverlay } from "@/features/core/ui/components/overlay";
import { ThemePreferenceSwitch } from "@/features/ui-theme/ui/theme-preference-switch";
import type { UIThemePreference } from "@/utils/ui-theme-bootstrap";
import { MoonIcon, SunIcon } from "@/features/icons";
import type { DashboardActionBarLogic } from "../../action-bar/logic";

const THEME_PREFERENCE_OPTIONS: UIThemePreference[] = [
  "light",
  "dark",
  "system",
];

export const DashboardActionBarThemeSelector = ({
  logic,
  state,
  currentColorTheme,
  currentThemePreference,
  tooltipPlacement,
  themeSelectorTargetElement,
  setThemeSelectorTargetElement,
  popoverBinding,
}: {
  logic: DashboardActionBarLogic;
  state: DashboardActionBarLogic["state"];
  currentColorTheme: "light" | "dark";
  currentThemePreference: UIThemePreference;
  tooltipPlacement: "left" | "right";
  themeSelectorTargetElement: HTMLElement | null;
  setThemeSelectorTargetElement: (element: HTMLElement | null) => void;
  popoverBinding: ReturnType<typeof useOverlay>;
}) => {
  return (
    <div className={"flex"}>
      <LazyTooltip
        render={
          <Button
            onClick={logic.toggleThemeSelector}
            variant={"ghost"}
            size="icon-xl"
            aria-label="Change theme"
            aria-expanded={state.isThemeSelectorOpen}
            aria-pressed={state.isThemeSelectorOpen}
            ref={setThemeSelectorTargetElement}
          >
            {currentColorTheme === "light" ? (
              <SunIcon className="shrink-0 size-4.5 sm:size-4" />
            ) : (
              <MoonIcon className="shrink-0 size-4.5 sm:size-4" />
            )}
          </Button>
        }
        side={tooltipPlacement}
        align="center"
        sideOffset={4}
        content={"Theme"}
      />
      {(state.isThemeSelectorOpen || state.hasThemeSelectorMounted) &&
        themeSelectorTargetElement && (
          <Popover {...popoverBinding.rootProps} modal={false}>
            <PopoverPopup
              tooltipStyle
              anchor={themeSelectorTargetElement}
              {...popoverBinding.positionProps}
              portalProps={popoverBinding.portalProps}
              {...popoverBinding.popupProps}
              {...popoverBinding.focusProps}
            >
              <ThemePreferenceSwitch
                value={currentThemePreference}
                onValueChange={(value) =>
                  logic.selectThemePreference(
                    value,
                    THEME_PREFERENCE_OPTIONS.map((option) => ({
                      value: option,
                    })),
                    currentThemePreference,
                  )
                }
              />
            </PopoverPopup>
          </Popover>
        )}
    </div>
  );
};
