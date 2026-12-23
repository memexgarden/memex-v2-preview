import type { ComponentProps } from "react";
import type { SidebarLogicDependencies } from "./logic-state";
import type { Mode } from "./sidebar-logic";
import type { SidebarViewPlugin } from "./sidebar-view-plugin";

type AccountMenu = SidebarLogicDependencies["uiCapabilities"]["accountMenu"];
type MenuContentProps = ComponentProps<AccountMenu["MemexMenuContent"]>;

interface AccountMenuThemeProps {
  accountMenu: AccountMenu;
  viewLogic: SidebarViewPlugin;
  currentThemePreference: MenuContentProps["currentThemePreference"];
  featurebaseJwtToken: MenuContentProps["featurebaseJwtToken"];
  helpTheme: MenuContentProps["helpTheme"];
  globalLogic: SidebarLogicDependencies["globalLogic"];
}

export const SidebarAccountMenuPopup = ({
  accountMenu: { MemexMenuOverlay },
  isOpen,
  targetElement,
  mode,
  useTabletActionRibbon,
  triggerPosition,
  viewLogic,
  currentThemePreference,
  featurebaseJwtToken,
  helpTheme,
  globalLogic,
}: AccountMenuThemeProps & {
  isOpen: boolean;
  targetElement: HTMLElement;
  mode: Mode;
  useTabletActionRibbon: boolean;
  triggerPosition: "top" | "bottom";
}) => (
  <MemexMenuOverlay
    isOpen={isOpen}
    targetRef={targetElement}
    placement={
      mode === "sidebar"
        ? "left-end"
        : useTabletActionRibbon || triggerPosition === "bottom"
          ? "top-start"
          : "bottom-start"
    }
    onClose={() => viewLogic.setSidebarMenuOpen(false)}
    onOpenSettings={viewLogic.openSettingsFromMenu}
    currentThemePreference={currentThemePreference}
    featurebaseJwtToken={featurebaseJwtToken}
    helpTheme={helpTheme}
    helpMenuLabel="Help & Support Chat"
    showChatWithUs={false}
    onSelectTheme={(option) => {
      void globalLogic.setColorThemePreference(option);
    }}
  />
);

export const PhoneShellMenuContent = ({
  accountMenu: { MemexMenuContent },
  viewLogic,
  currentThemePreference,
  featurebaseJwtToken,
  helpTheme,
  globalLogic,
}: AccountMenuThemeProps) => (
  <MemexMenuContent
    onClose={() => viewLogic.setSidebarMenuOpen(false)}
    onOpenSettings={viewLogic.openSettingsFromMenu}
    currentThemePreference={currentThemePreference}
    featurebaseJwtToken={featurebaseJwtToken}
    helpTheme={helpTheme}
    helpViewWidth="100%"
    helpViewHeight="100%"
    showChatWithUs={false}
    onSelectTheme={(option) => {
      void globalLogic.setColorThemePreference(option);
    }}
  />
);
