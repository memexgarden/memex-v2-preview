import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type {
    AuthSessionPayload,
    OAuthProviderId,
} from '@app/common/features/auth/services/types'
import type { WebExtensionServiceInterface } from '@/features/web-extension-api/types'
import type { RuntimeConfig } from '@app/common/services/runtime-config'
import { isEmulator } from '@/utils/env'
import { resolveMemexApiUrl } from '@app/common/features/self-hosting/endpoints'
type ResultMessage = {
    type: 'MEMEX_OFFSCREEN_AUTH_RESULT'
    provider: OAuthProviderId
    credential: AuthSessionPayload
}
type ErrorMessage = {
    type: 'MEMEX_OFFSCREEN_AUTH_ERROR'
    provider: OAuthProviderId
    error: {
        code?: string | null
        message?: string | null
    }
}
let cancelActiveAuth: (() => void) | null = null
function sendToBackground(
    webExtension: WebExtensionServiceInterface,
    message: ResultMessage | ErrorMessage,
    logger: LoggerServiceInterface,
): void {
    void webExtension
        .sendRuntimeMessage({
            message,
        })
        .catch((error: unknown) => {
            logger.error('Failed to send message to background', { error })
        })
}
export function startOffscreenAuth({
    provider,
    scopes,
    webExtension,
    runtimeConfig,
    logger,
}: {
    provider: OAuthProviderId
    scopes: string | null
    webExtension: WebExtensionServiceInterface
    runtimeConfig: RuntimeConfig
    logger: LoggerServiceInterface
}): void {
    cancelActiveAuth?.()
    const useEmulator = isEmulator(runtimeConfig)
    const offscreenOAuthUrl = resolveMemexApiUrl(
        runtimeConfig.publicOrigin,
        'offscreen-oauth',
    )
    const iframeOrigin = new URL(offscreenOAuthUrl).origin
    document.getElementById('memex-offscreen-oauth-iframe')?.remove()
    const iframe = document.createElement('iframe')
    iframe.id = 'memex-offscreen-oauth-iframe'
    const emulatorParam = useEmulator ? '&emulator=true' : ''
    const scopesParam = scopes ? `&scopes=${encodeURIComponent(scopes)}` : ''
    iframe.src = `${offscreenOAuthUrl}?provider=${encodeURIComponent(provider)}${emulatorParam}${scopesParam}`
    iframe.style.width = '1px'
    iframe.style.height = '1px'
    iframe.style.border = '0'
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null
    const handleMessage = (event: MessageEvent) => {
        if (
            event.source !== iframe.contentWindow ||
            (event.origin !== iframeOrigin &&
                event.origin !== '*' &&
                event.origin !== 'null')
        ) {
            return
        }
        const data = event.data as
            | {
                  type: 'MEMEX_OFFSCREEN_OAUTH_RESULT'
                  provider: OAuthProviderId
                  credential: AuthSessionPayload
              }
            | {
                  type: 'MEMEX_OFFSCREEN_OAUTH_ERROR'
                  provider: OAuthProviderId
                  error: {
                      code?: string | null
                      message?: string | null
                  }
              }
            | undefined
        if (
            data?.type !== 'MEMEX_OFFSCREEN_OAUTH_RESULT' &&
            data?.type !== 'MEMEX_OFFSCREEN_OAUTH_ERROR'
        ) {
            return
        }
        cleanup()
        if (data.type === 'MEMEX_OFFSCREEN_OAUTH_RESULT') {
            sendToBackground(
                webExtension,
                {
                    type: 'MEMEX_OFFSCREEN_AUTH_RESULT',
                    provider: data.provider,
                    credential: data.credential,
                },
                logger,
            )
            return
        }
        sendToBackground(
            webExtension,
            {
                type: 'MEMEX_OFFSCREEN_AUTH_ERROR',
                provider: data.provider || provider,
                error: data.error,
            },
            logger,
        )
    }
    const cleanup = () => {
        if (timeoutHandle) {
            clearTimeout(timeoutHandle)
        }
        window.removeEventListener('message', handleMessage)
        iframe.remove()
        if (cancelActiveAuth === cleanup) {
            cancelActiveAuth = null
        }
    }
    cancelActiveAuth = cleanup
    window.addEventListener('message', handleMessage)
    timeoutHandle = setTimeout(() => {
        cleanup()
        sendToBackground(
            webExtension,
            {
                type: 'MEMEX_OFFSCREEN_AUTH_ERROR',
                provider,
                error: {
                    message: 'OAuth timeout - popup may have been blocked',
                },
            },
            logger,
        )
    }, 60000)
    document.documentElement.appendChild(iframe)
}
