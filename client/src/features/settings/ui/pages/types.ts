import type { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import type { useUIContext } from "@/features/core/live/ui/context-provider";
import type { SettingsLogic } from "../logic";
import type { SettingsLogicState } from "../logic-state";
import type {
  SettingsViewLogic,
  SettingsViewLogicState,
} from "../settings-view-logic";
export interface SettingsPageProps {
  context: ReturnType<typeof useUIContext>;
  logic: SettingsLogic;
  state: SettingsLogicState;
  viewLogic: SettingsViewLogic;
  viewState: SettingsViewLogicState;
  settings: ReturnType<typeof hydrateUserSettingsFromStorage>;
  /** Hides what only works with a keyboard or in the browser extension. */
  isPhoneApp: boolean;
  /** The settings are shown in a bottom sheet. */
  isInSheet: boolean;
}
