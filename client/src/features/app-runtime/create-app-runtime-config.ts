import {
    createRuntimeConfig,
    type RuntimeConfig,
} from '@app/common/services/runtime-config'
import { getClientPublicEndpoints } from '@/setup/api-url'

export interface ClientRuntimeConfig extends RuntimeConfig {
    readonly isWebApp: boolean
    readonly releaseVersion: string
}

export const createAppRuntimeConfig = (): ClientRuntimeConfig => {
    const environment = import.meta.env ?? {}
    const runtimeConfig = createRuntimeConfig({
        environment: {
            useEmulator: environment.VITE_USE_EMULATOR,
            mode: environment.MODE,
            publicOrigin: getClientPublicEndpoints().publicOrigin,
            isVitest: environment.VITEST,
            vitestPoolId: environment.VITEST_POOL_ID,
            vitestWorkerId: environment.VITEST_WORKER_ID,
            nodeEnv: environment.NODE_ENV,
        },
    })
    return Object.freeze({
        ...runtimeConfig,
        isWebApp: environment.ENVIRONMENT_WEB_APP,
        releaseVersion: environment.VITE_MEMEX_RELEASE_VERSION,
    })
}
