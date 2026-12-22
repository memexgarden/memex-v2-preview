import type {
  KeyboardShortcut,
  ShortcutActionId,
  UserSettings,
} from "@app/common/features/users/types";
import { postMobileHotkeyDiagnostic } from "@/features/mobile-browser/ui/hotkey-diagnostics";
import type { SettingsGlobalLogicPluginDependencies } from "../ui/settings-global-plugin-types";

type ShortcutPageDeps = Pick<
  SettingsGlobalLogicPluginDependencies,
  "browserLocation" | "isPageReadyForStorageOps"
>;

function getShortcutBindingOptions(actionId: ShortcutActionId) {
  if (
    actionId !== "search" &&
    actionId !== "askAi" &&
    actionId !== "savePage" &&
    actionId !== "toggleAudioRecording"
  ) {
    return undefined;
  }
  return {
    allowShiftModifier: true,
    ...(actionId === "toggleAudioRecording"
      ? {
          allowInsideEditor: true,
          preferFocusedEditorVoiceInput: true,
        }
      : {}),
  };
}

function isShortcutsAllowedForPage(
  settings: UserSettings,
  deps: ShortcutPageDeps,
): boolean {
  if (!settings?.shortcuts?.config?.enabled) {
    return false;
  }
  const blocklist = settings.shortcuts.config.blocklist ?? [];
  const currentUrl = deps.browserLocation.getCurrentUrl();
  const isPageReady = deps.isPageReadyForStorageOps();
  return isPageReady && !blocklist.some((item) => currentUrl.includes(item));
}

function areShortcutsEqual(
  first: KeyboardShortcut | null,
  second: KeyboardShortcut | null,
): boolean {
  if (first == null || second == null) {
    return first === second;
  }
  return first[0] === second[0] && first[1] === second[1];
}

/**
 * Unbinds the shortcuts that change from `prevState` to `nextState`, then
 * binds their new keys. Returns whether shortcuts are allowed on this page
 * for `nextState`; the plugin keeps that value for the next rebind.
 */
export function rebindSettingsShortcuts({
  deps,
  prevState,
  prevShortcutsAllowed,
  nextState,
  getSettings,
}: {
  deps: ShortcutPageDeps &
    Pick<SettingsGlobalLogicPluginDependencies, "keyboardShortcuts" | "events">;
  prevState: UserSettings | undefined;
  prevShortcutsAllowed: boolean;
  nextState: UserSettings;
  getSettings: () => UserSettings | undefined;
}): boolean {
  const { keyboardShortcuts } = deps;
  const nextShortcutsAllowed = isShortcutsAllowedForPage(nextState, deps);
  const prevActions = prevState?.shortcuts?.actions;
  const changes = nextState.shortcuts.actions.flatMap((action) => {
    const previous = prevActions?.find((item) => item.id === action.id);
    const prevShortcut =
      previous?.config.enabled && prevShortcutsAllowed
        ? previous.config.shortcut
        : null;
    const nextShortcut =
      action.config.enabled && nextShortcutsAllowed
        ? action.config.shortcut
        : null;
    return areShortcutsEqual(prevShortcut, nextShortcut)
      ? []
      : [{ action, prevShortcut, nextShortcut }];
  });
  for (const { action, prevShortcut } of changes) {
    if (prevShortcut) {
      keyboardShortcuts.unbindShortcut(
        prevShortcut,
        getShortcutBindingOptions(action.id),
      );
    }
  }
  for (const { action: nextAction, nextShortcut } of changes) {
    if (nextShortcut) {
      keyboardShortcuts.bindShortcut(
        nextShortcut,
        (event) => {
          if (!isShortcutsAllowedForPage(getSettings() ?? nextState, deps)) {
            return;
          }
          // Voice input handles this shortcut in a focused
          // editor; elsewhere it does nothing.
          if (nextAction.id === "toggleAudioRecording") {
            return;
          }
          postMobileHotkeyDiagnostic({
            stage: "shortcut-emitted",
            runtimeId:
              event?.diagnosticTraceId ?? "keyboard-shortcuts:missing-trace",
            traceId: event?.diagnosticTraceId,
            shortcutId: nextAction.id,
            details: {
              shiftKey: event?.shiftKey === true,
            },
          });
          deps.events.emitDetached({
            type: "shortcutTriggered",
            shortcutId: nextAction.id,
            ...(event?.diagnosticTraceId
              ? {
                  diagnosticTraceId: event.diagnosticTraceId,
                }
              : {}),
            ...(event?.shiftKey === true
              ? {
                  shiftKey: true,
                }
              : {}),
          });
        },
        getShortcutBindingOptions(nextAction.id),
      );
    }
  }
  return nextShortcutsAllowed;
}

/** Unbinds the enabled shortcut actions of the settings. */
export function unbindSettingsShortcuts(
  keyboardShortcuts: SettingsGlobalLogicPluginDependencies["keyboardShortcuts"],
  settings: UserSettings | undefined,
): void {
  if (settings?.shortcuts?.actions) {
    for (const action of settings.shortcuts.actions) {
      if (action.config.enabled) {
        keyboardShortcuts.unbindShortcut(
          action.config.shortcut,
          getShortcutBindingOptions(action.id),
        );
      }
    }
  }
}
