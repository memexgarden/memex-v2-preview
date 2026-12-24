import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { UserSettings } from "@app/common/features/users/types";
import type { ExtGlobalUIState } from "@/features/global-ui-state/types";
import type { SettingsBackgroundRemoteInterface } from "@/features/settings/logic/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { AiExecutionsBackgroundRemoteInterface } from "@/features/ai-runtime/logic/types";
import type { KeyboardShortcutsServiceInterface } from "@/features/keyboard-shortcuts/types";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { BrowserLocationServiceInterface } from "../services/types";

type SettingsPluginEvent = Extract<
  ExtUIEvent,
  | {
      type: "highlightColorSettingChange";
    }
  | {
      type: "shortcutTriggered";
    }
>;
export interface SettingsGlobalLogicPluginDependencies {
  logger: LoggerServiceInterface;
  getUser(): ExtGlobalUIState["user"];
  updateUserSettings(settings: UserSettings): void;
  auth: Pick<BackgroundModuleRemoteInterfaces["auth"], "getCurrentAuthUser">;
  /**
   * The page helper has no session and cannot read the stored settings. The
   * sidebar view repeats each of its saves in its own plugin, which checks
   * the account.
   */
  pageHelperMode?: boolean;
  errorHandling: Pick<
    BackgroundModuleRemoteInterfaces["errorHandling"],
    "events"
  >;
  settings: Pick<
    SettingsBackgroundRemoteInterface,
    | "events"
    | "getSettings"
    | "manageXSync"
    | "refreshSettings"
    | "updateSettings"
  >;
  aiExecutions: Pick<
    AiExecutionsBackgroundRemoteInterface,
    "events" | "listConnectionModels"
  >;
  keyboardShortcuts: Pick<
    KeyboardShortcutsServiceInterface,
    "bindShortcut" | "unbindShortcut"
  >;
  browserLocation: BrowserLocationServiceInterface;
  events: {
    emitDetached(event: SettingsPluginEvent): void;
  };
  isPageReadyForStorageOps(): boolean;
}
