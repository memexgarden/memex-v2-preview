import type { WelcomeStorageInterface } from '../storage/welcome-storage'
import type { WelcomeBackgroundRemoteInterface } from './types'
import type { NativeRuntimeServiceInterface } from '../services/native-runtime-service'
import type { WelcomeCloudServiceInterface } from '../services/welcome-cloud-service'

export interface WelcomeBackgroundDependencies {
    nativeRuntime: NativeRuntimeServiceInterface
    welcomeCloud: WelcomeCloudServiceInterface
    storage: WelcomeStorageInterface
}

export class WelcomeBackground {
    readonly remoteInterface: WelcomeBackgroundRemoteInterface

    constructor(deps: WelcomeBackgroundDependencies) {
        this.remoteInterface = {
            saveSidebarPage: async ({ url, authSession }) => {
                await deps.welcomeCloud.saveContentEntity({
                    url,
                    authSession,
                    functionsUrl:
                        deps.nativeRuntime.getNativeMobileFunctionsUrl(),
                    publishableKey:
                        deps.nativeRuntime.getNativeMobilePublishableKey(),
                })
            },
            getMobileActionSidebarVisibility: () =>
                deps.storage.getMobileActionSidebarVisibility(),
            setMobileActionSidebarVisibility: (isVisible) =>
                deps.storage.setMobileActionSidebarVisibility(isVisible),
            buildWebViewPreloadStorageStatements: (params) =>
                deps.storage.buildPreloadStorageStatements(params),
            buildWebViewSharePayloadStorageScript: (params) =>
                deps.storage.buildSharePayloadInjectionScript(params),
        }
    }
}

export type { WelcomeBackgroundRemoteInterface } from './types'
