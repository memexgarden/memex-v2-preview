import type { MemexCompatibilityErrorEnvelope } from '@app/common/features/self-hosting/contracts'
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from '@app/common/features/self-hosting/endpoints'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'
import type { MemexAuthClient } from '@/features/auth/services/memex-auth-client'
import {
    configureExtensionBackendProfiles,
    setupBackendProfileRuntime,
} from '@/features/self-hosting/extension/backend-profiles'
import {
    handleCompatibilityError,
    setupExtensionUpdateCoordinator,
} from '@/features/self-hosting/extension/update-coordinator'
import { AdminUpdateService } from '@/features/self-hosting/services/admin-update-service'
import { BackendProfileHttpService } from '@/features/self-hosting/services/backend-profile-http-service'
import { ChromeExtensionUpdateService } from '@/features/self-hosting/services/chrome-extension-update-service'

export function setupExtensionBackendProfileConfig(): void {
    const bundledWebAppOrigin = import.meta.env.VITE_MEMEX_WEB_APP_ORIGIN
    const isLocalWebRuntime = Boolean(import.meta.env.VITE_IS_LOCAL_WEB_RUNTIME)
    const hostedAppOrigin =
        import.meta.env.VITE_MEMEX_PUBLIC_ORIGIN?.trim() ||
        HOSTED_MEMEX_PUBLIC_ORIGIN
    const hostedWebAppOrigin =
        (isLocalWebRuntime && bundledWebAppOrigin?.trim()) || hostedAppOrigin
    configureExtensionBackendProfiles({
        hostedAppOrigin,
        hostedWebAppOrigin,
        bundledWebAppOrigin,
        isLocalWebRuntime,
    })
}

export function setupExtensionBackendProfileBackground({
    auth,
    logger,
    getPairingAuth,
    webExtAPIs,
    errorHandling,
}: Pick<Parameters<typeof setupBackendProfileRuntime>[0], 'getPairingAuth'> & {
    auth: MemexAuthClient
    logger: LoggerServiceInterface
    webExtAPIs: typeof chrome
    errorHandling: Pick<ErrorHandlingServiceInterface, 'captureError'>
}) {
    const adminUpdate = new AdminUpdateService()
    const extensionUpdate = new ChromeExtensionUpdateService(webExtAPIs)
    const { checkCompatibility } = setupBackendProfileRuntime({
        auth,
        logger,
        getPairingAuth,
        adminUpdate,
        extensionUpdate,
        backendProfileHttp: new BackendProfileHttpService(),
    })
    setupExtensionUpdateCoordinator({
        checkCompatibility,
        extensionUpdate,
        errorHandling,
    })
    return {
        adminUpdate,
        onCompatibilityError: (envelope: MemexCompatibilityErrorEnvelope) =>
            handleCompatibilityError({ envelope, extensionUpdate }),
    }
}
