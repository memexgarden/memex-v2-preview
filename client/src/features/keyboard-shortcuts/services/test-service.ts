import type { ContentScriptServicesDeps } from "@/features/core/live/services/content-script/types";
import type { ShortcutBindingOptions, ShortcutTriggerEvent } from "../types";
import { SorensenKeyboardShortcutsService } from "./sorensen-keyboard-shortcuts-service";
import type { KeyboardShortcut } from "@app/common/features/users/types";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";

function buildKeyboardShortcutsTestServiceDeps(): ContentScriptServicesDeps {
  return {
    window,
    document,
    runtimeConfig: createAppRuntimeConfig(),
    webExtAPIs: {} as typeof chrome,
    bgModules: {} as ContentScriptServicesDeps["bgModules"],
    getServices: () => {
      throw new Error(
        "KeyboardShortcutsTestService default deps do not provide services",
      );
    },
  };
}

export class KeyboardShortcutsTestService extends SorensenKeyboardShortcutsService {
  constructor(
    deps: ContentScriptServicesDeps = buildKeyboardShortcutsTestServiceDeps(),
  ) {
    super(deps);
  }

  async initialize(): Promise<void> {}

  async cleanup(): Promise<void> {}

  bindShortcut(
    _shortcut: KeyboardShortcut,
    _onShortcutTriggered?: (event?: ShortcutTriggerEvent) => void,
    _options?: ShortcutBindingOptions,
  ): void {}

  unbindShortcut(
    _shortcut: KeyboardShortcut,
    _options?: ShortcutBindingOptions,
  ): void {}
}
