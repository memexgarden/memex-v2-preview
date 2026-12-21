import type { ExtensionManagementServiceInterface } from './types'

export class ChromeExtensionManagementService implements ExtensionManagementServiceInterface {
    constructor(private readonly browser: Pick<typeof chrome, 'management'>) {}

    uninstallSelf(options: { showConfirmDialog: boolean }): Promise<void> {
        return this.browser.management.uninstallSelf(options)
    }
}
