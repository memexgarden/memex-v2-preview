export interface ExtensionUninstallBridgeServiceInterface {
    requestSelfUninstall(options?: { timeoutMs?: number }): Promise<void>
    setupSelfUninstallBridge(uninstallSelf: () => Promise<void>): () => void
}

export interface ExtensionManagementServiceInterface {
    uninstallSelf(options: { showConfirmDialog: boolean }): Promise<void>
}

export interface BrowserLocationServiceInterface {
    getCurrentUrl(): string
}
