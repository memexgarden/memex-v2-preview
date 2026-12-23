import { useUIContext } from "@/features/core/live/ui/context-provider";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { useUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import { getHostedMemexUrl } from "@/features/core/utils/memex-url-utils";
export const DashboardAccountMenuSheetBody = (props: {
  legalPageQuery: string;
  onClose: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
  /** True while a view other than the menu is open; the sheet then fills the screen. */
  onFullHeightChange: (isFullHeight: boolean) => void;
}) => {
  const context = useUIContext();
  const { MemexMenuContent } = useUICapabilities().accountMenu;
  const globalState = useLogicState(context.globalLogic);
  const colorThemePreference = globalState.colorThemePreference;
  const featurebaseJwtToken = globalState.user?.featurebaseJwtToken;
  const colorTheme = globalState.colorTheme;
  return (
    <div className="p-6">
      <MemexMenuContent
        onClose={props.onClose}
        currentThemePreference={colorThemePreference ?? "system"}
        featurebaseJwtToken={featurebaseJwtToken}
        helpTheme={colorTheme}
        privacyUrl={getHostedMemexUrl(`/privacy${props.legalPageQuery}`)}
        helpViewWidth="100%"
        helpViewHeight="100%"
        onOpenSettings={props.onOpenSettings}
        onSelectTheme={(option) => {
          void context.globalLogic.setColorThemePreference(option);
        }}
        onLogout={props.onLogout}
        onViewChange={(view) => props.onFullHeightChange(view !== "menu")}
      />
    </div>
  );
};
