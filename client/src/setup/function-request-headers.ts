import {
    MEMEX_PROTOCOL_VERSION,
    createMemexClientRequestHeaders,
} from '@app/common/features/self-hosting/client-request-headers'
import type { GlobalWithMemexWebRuntimeConfig } from '@app/common/features/self-hosting/runtime-config'
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from '@app/common/features/self-hosting/runtime-config-global'
import { MEMEX_TEST_FIXTURE_BUNDLE_HEADER } from '@/features/cloud-functions/services/constants'

const UI_E2E_FIXTURE_BUNDLE_QUERY_PARAM = 'ui-e2e-fixture-bundle'

function getUiE2eFunctionRequestHeaders(): Record<string, string> {
    const isLoopbackRuntime =
        typeof window !== 'undefined' &&
        (window.location.hostname === '127.0.0.1' ||
            window.location.hostname === 'localhost')
    if (
        typeof window === 'undefined' ||
        (import.meta.env.VITE_UI_E2E !== '1' && !isLoopbackRuntime)
    ) {
        return {}
    }

    const fixtureBundleId = new URL(window.location.href).searchParams
        .get(UI_E2E_FIXTURE_BUNDLE_QUERY_PARAM)
        ?.trim()
    if (!fixtureBundleId || !/^[a-z0-9-]+$/u.test(fixtureBundleId)) {
        return {}
    }

    return {
        [MEMEX_TEST_FIXTURE_BUNDLE_HEADER]: fixtureBundleId,
    }
}

export function getWebFunctionRequestHeaders(): Record<string, string> {
    const runtimeConfig = (globalThis as GlobalWithMemexWebRuntimeConfig)[
        MEMEX_RUNTIME_CONFIG_GLOBAL
    ]
    const isMobile =
        typeof window !== 'undefined' &&
        typeof (
            window as Window & {
                ReactNativeWebView?: {
                    postMessage?: (message: string) => void
                }
            }
        ).ReactNativeWebView?.postMessage === 'function'

    return createMemexClientRequestHeaders({
        clientType: isMobile ? 'mobile' : 'web',
        clientVersion: import.meta.env.VITE_MEMEX_RELEASE_VERSION,
        protocolMin: MEMEX_PROTOCOL_VERSION,
        protocolMax: MEMEX_PROTOCOL_VERSION,
        ...(runtimeConfig?.instanceId
            ? { instanceId: runtimeConfig.instanceId }
            : {}),
        ...getUiE2eFunctionRequestHeaders(),
    })
}
