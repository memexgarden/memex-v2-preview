import type { ExtensionManagementServiceInterface } from "./types";

export class ChromeExtensionManagementService implements ExtensionManagementServiceInterface {
  constructor(
    private readonly deps: { browser: Pick<typeof chrome, "management"> },
  ) {}

  uninstallSelf(options: { showConfirmDialog: boolean }): Promise<void> {
    return this.deps.browser.management.uninstallSelf(options);
  }
}
