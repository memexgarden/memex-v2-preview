import type { LoggerServiceInterface } from '@app/common/features/core/services/types'

export async function createKindleImportServices(webExtAPIs: typeof chrome) {
    const [
        { KindleImportHttpService },
        { KindleImportBrowserService },
        { LocalStorageStorage },
        { isExtensionCommandBridgeSender },
    ] = await Promise.all([
        import('@/features/kindle-import/services/kindle-import-http-service'),
        import('@/features/kindle-import/services/kindle-import-browser-service'),
        import('@/features/local-storage/storage'),
        import('@/features/web-extension-api/background/command-bridge'),
    ])
    const browserService = new KindleImportBrowserService(webExtAPIs)
    return {
        httpService: new KindleImportHttpService(
            globalThis.fetch.bind(globalThis),
        ),
        browserService,
        alarmStorage: new LocalStorageStorage(webExtAPIs.storage.local),
        isCommandBridgeSender: (sender: chrome.runtime.MessageSender) =>
            isExtensionCommandBridgeSender(
                sender,
                browserService.getRuntimeId(),
            ),
    }
}

export async function createKindleClippingsStorage({
    webExtAPIs,
    logger,
}: {
    webExtAPIs: typeof chrome
    logger: LoggerServiceInterface
}) {
    const { KindleClippingsToolStorage } =
        await import('@/features/kindle-clippings/storage')
    return new KindleClippingsToolStorage(
        webExtAPIs.storage.local,
        getKindleClippingsIndexedDB,
        logger,
    )
}

function getKindleClippingsIndexedDB(): IDBFactory | undefined {
    if (typeof globalThis.indexedDB !== 'undefined') {
        return globalThis.indexedDB
    }

    try {
        return (globalThis as { self?: { indexedDB?: IDBFactory } }).self
            ?.indexedDB
    } catch {
        return undefined
    }
}
