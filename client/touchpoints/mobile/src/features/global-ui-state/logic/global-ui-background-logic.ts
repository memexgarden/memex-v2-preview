import { Logic } from "@app/common/features/core/logic/logic";
import type { ShellThemeStorageInterface } from "../storage/types";
import type { GlobalUIBackgroundRemoteInterface } from "./types";

export class GlobalUIBackgroundLogic extends Logic<
  { shellThemeStorage: ShellThemeStorageInterface },
  Record<string, never>
> {
  readonly remoteInterface: GlobalUIBackgroundRemoteInterface = {
    getColorTheme: () => this.deps.shellThemeStorage.getColorTheme(),
    setColorTheme: (colorTheme) =>
      this.deps.shellThemeStorage.setColorTheme(colorTheme),
    getColorThemePreference: () =>
      this.deps.shellThemeStorage.getColorThemePreference(),
    setColorThemePreference: (colorThemePreference) =>
      this.deps.shellThemeStorage.setColorThemePreference(colorThemePreference),
  };

  constructor(deps: { shellThemeStorage: ShellThemeStorageInterface }) {
    super({ deps, initialState: {} });
  }
}

export type { GlobalUIBackgroundRemoteInterface } from "./types";
