import { AuthBackground } from '~/features/auth/background'
import { GlobalUIBackground } from '~/features/global-ui-state/background'
import { MobileContentScriptBackground } from '~/features/mobile-content-script-cache/background'
import { MobileContentScriptStorage } from '~/features/mobile-content-script-cache/storage'
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from '@app/common/features/self-hosting/endpoints'
import { calculateSha256Hex } from '~/utils/sha256'
import { WelcomeBackground } from '~/features/welcome/background'
import { SavedPageBackground } from '~/features/welcome/background/saved-page'
import { LinkSaveQueueBackground } from '~/features/welcome/background/save-queue'
import {
    MobileInstanceBackground,
    type MobileInstanceBackgroundDependencies,
} from '~/features/welcome/background/mobile-instance'
import { WelcomeStorage } from '~/features/welcome/storage/welcome-storage'
import type { Services } from '~/services/types'
import type { MobileStorageModules } from '~/storage'
import type { Background } from './types'

export type { Background } from './types'

export function setupBackgrounds(
    services: Services,
    storage: MobileStorageModules,
    mobileInstance?: MobileInstanceBackgroundDependencies,
): Background {
    const usesProductionBackend =
        services.nativeRuntime.shouldUseProductionBackend()
    const origin = services.runtimeConfig.publicOrigin
    // Released hosted builds already have offline bundles at the unscoped paths.
    const instanceCacheScope =
        origin === HOSTED_MEMEX_PUBLIC_ORIGIN
            ? undefined
            : calculateSha256Hex(origin)
    const mobileContentScriptCache = new MobileContentScriptBackground({
        service: services.mobileContentScript,
        errorHandling: services.errorHandling,
        storage: new MobileContentScriptStorage({
            asyncStorage: storage.asyncStorage,
            sourceFileStorage: storage.fileSystem,
            instanceScope: instanceCacheScope,
        }),
        manifestUrl: services.nativeRuntime.getMobileWebAppUrl(
            '/sidebar-runtime/manifest.json',
        ),
        appVersion: services.nativeRuntime.appVersion,
        isProduction: usesProductionBackend,
    })
    const welcomeStorage = new WelcomeStorage(storage.asyncStorage)
    const welcome = new WelcomeBackground({
        nativeRuntime: services.nativeRuntime,
        welcomeCloud: services.welcomeCloud,
        storage: welcomeStorage,
    })

    return {
        linkSaveQueue: new LinkSaveQueueBackground(welcomeStorage, services)
            .remoteInterface,
        savedPage: new SavedPageBackground(services.welcomeCloud)
            .remoteInterface,
        auth: new AuthBackground(storage.nativeAuthSession).remoteInterface,
        globalUI: new GlobalUIBackground(storage.shellTheme).remoteInterface,
        mobileContentScriptCache,
        welcome: welcome.remoteInterface,
        ...(mobileInstance && {
            mobileInstance: new MobileInstanceBackground(mobileInstance)
                .remoteInterface,
        }),
    }
}
