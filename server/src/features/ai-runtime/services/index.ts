import { ProviderRuntimeService } from '@app/common/features/ai-runtime/provider-runtime-service'
import { getEnv, isEmulator } from '~/utils/env'

export * from '@app/common/features/ai-runtime/provider-runtime-service'

const DEFAULT_LOCAL_PROVIDER_RUNTIME_URL = 'http://127.0.0.1:18084'

export function createProviderRuntimeService() {
    if (getEnv('MEMEX_PROVIDER_RUNTIME_ENABLED') === 'false') {
        return undefined
    }
    return new ProviderRuntimeService({
        serviceUrl:
            getEnv('PROVIDER_RUNTIME_URL') ||
            (isEmulator() ? DEFAULT_LOCAL_PROVIDER_RUNTIME_URL : ''),
        internalToken: getEnv('PROVIDER_RUNTIME_INTERNAL_TOKEN'),
    })
}
