import type { MemexStoredCompatibility } from '@/features/self-hosting/profiles'
import type { ExtensionUpdateServiceInterface } from '../services/types'

export const MEMEX_BLOCKED_UPDATE_STORAGE_KEY =
    'memex-self-hosting:blocked-update:v1'

async function requestExtensionUpdateIfAvailable(
    extensionUpdate: ExtensionUpdateServiceInterface,
): Promise<void> {
    if (!extensionUpdate.canRequestUpdate()) return
    await chrome.storage.local.set({
        [MEMEX_BLOCKED_UPDATE_STORAGE_KEY]: true,
    })
    await extensionUpdate.requestUpdate().catch(() => undefined)
}

export async function applyCompatibilitySignal({
    compatibility,
    extensionUpdate,
}: {
    compatibility: MemexStoredCompatibility
    extensionUpdate: ExtensionUpdateServiceInterface
}): Promise<void> {
    if (!compatibility.blocked) {
        await Promise.all([
            extensionUpdate.setBadgeText(''),
            extensionUpdate.setTitle('Memex'),
            chrome.storage.local.remove(MEMEX_BLOCKED_UPDATE_STORAGE_KEY),
        ])
        return
    }

    const extensionMustUpdate = compatibility.componentToUpdate === 'extension'
    await Promise.all([
        extensionUpdate.setBadgeText(extensionMustUpdate ? 'EXT' : 'SRV'),
        extensionUpdate.setTitle(
            extensionMustUpdate
                ? `Memex extension update required: ${compatibility.message}`
                : `Memex server update required: ${compatibility.message}`,
        ),
    ])
    if (extensionMustUpdate) {
        await requestExtensionUpdateIfAvailable(extensionUpdate)
    }
}
