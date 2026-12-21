import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'
import type { MemexCompatibilityErrorEnvelope } from '@app/common/features/self-hosting/contracts'
import {
    MEMEX_COMPATIBILITY_STORAGE_KEY,
    memexStoredCompatibilitySchema,
    type MemexStoredCompatibility,
} from '@/features/self-hosting/profiles'
import {
    applyActiveProfileCompatibility,
    getActiveBackendProfile,
} from './backend-profiles'
import { MEMEX_BLOCKED_UPDATE_STORAGE_KEY } from './compatibility-signal'
import type { ExtensionUpdateServiceInterface } from '../services/types'

const COMPATIBILITY_ALARM = 'memex-self-hosting:compatibility-check'

async function storeCompatibility(
    compatibility: MemexStoredCompatibility,
): Promise<void> {
    const stored = await chrome.storage.local.get(
        MEMEX_COMPATIBILITY_STORAGE_KEY,
    )
    const current =
        (stored[MEMEX_COMPATIBILITY_STORAGE_KEY] as Record<
            string,
            MemexStoredCompatibility
        > | null) ?? {}
    await chrome.storage.local.set({
        [MEMEX_COMPATIBILITY_STORAGE_KEY]: {
            ...current,
            [compatibility.profileId]: compatibility,
        },
    })
}

export async function handleCompatibilityError({
    envelope,
    extensionUpdate,
}: {
    envelope: MemexCompatibilityErrorEnvelope
    extensionUpdate: ExtensionUpdateServiceInterface
}): Promise<void> {
    const profile = await getActiveBackendProfile()
    const compatibility = memexStoredCompatibilitySchema.parse({
        profileId: profile.id,
        status: envelope.errorCode,
        blocked: envelope.blocked,
        componentToUpdate: envelope.componentToUpdate,
        message: envelope.message,
        serverVersion: envelope.serverVersion,
        extensionVersion: extensionUpdate.getExtensionVersion(),
        checkedAt: Date.now(),
        ...(envelope.helpUrl ? { helpUrl: envelope.helpUrl } : {}),
    })
    await storeCompatibility(compatibility)
    await applyActiveProfileCompatibility({ compatibility, extensionUpdate })
}

export function setupExtensionUpdateCoordinator({
    checkCompatibility,
    extensionUpdate,
    errorHandling,
}: {
    checkCompatibility: () => Promise<MemexStoredCompatibility>
    extensionUpdate: ExtensionUpdateServiceInterface
    errorHandling: Pick<ErrorHandlingServiceInterface, 'captureError'>
}): void {
    const captureError = (error: unknown) =>
        errorHandling.captureError(error, {
            context: 'self-hosting:compatibility-check',
            errorClass: 'yellow',
        })
    const checkAndSignalCompatibility = async () => {
        try {
            const compatibility = await checkCompatibility()
            await applyActiveProfileCompatibility({
                compatibility,
                extensionUpdate,
            })
        } catch (error) {
            captureError(error)
            await extensionUpdate.setTitle(
                'Memex could not check server compatibility.',
            )
        }
    }
    extensionUpdate.createAlarm({
        name: COMPATIBILITY_ALARM,
        delayInMinutes: 1,
        periodInMinutes: 60,
    })
    extensionUpdate.onAlarm((name) => {
        if (name !== COMPATIBILITY_ALARM) return
        void checkAndSignalCompatibility().catch(captureError)
    })
    extensionUpdate.onUpdateAvailable(() => {
        void chrome.storage.local
            .get(MEMEX_BLOCKED_UPDATE_STORAGE_KEY)
            .then((value) => {
                if (value[MEMEX_BLOCKED_UPDATE_STORAGE_KEY] === true) {
                    void chrome.storage.local
                        .remove(MEMEX_BLOCKED_UPDATE_STORAGE_KEY)
                        .finally(() => extensionUpdate.reload())
                }
            })
    })
    void checkAndSignalCompatibility().catch(captureError)
}
