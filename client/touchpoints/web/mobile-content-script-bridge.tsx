import { useEffect, type FC } from 'react'
import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import { MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE } from '@/features/auth/ui/mobile-auth-session-bridge'
import {
    MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
    MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
    MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
    type MobileContentScriptRpcRequestMessage,
    type MobileRpcRequest,
    type MobileRpcResponse,
} from '@/features/mobile-browser/ui/mobile-browser-bridge'
import type { OptionsContextType } from '@/options-script/types'
import { serializeRpcError } from '@/features/web-extension-rpc/error-serialization'

const REQUIRED_BRIDGE_METHOD_TIMEOUT_MS = 5_000
const REQUIRED_BRIDGE_METHOD_POLL_MS = 50

type MobileContentScriptBridgeWindow = Window &
    typeof globalThis & {
        ReactNativeWebView?: {
            postMessage(message: string): void
        }
        __memexMobileAuthSession?: AuthSessionPayload | null
    }

function getBridgeWindow(): MobileContentScriptBridgeWindow {
    return window as MobileContentScriptBridgeWindow
}

function postMobileBridgeMessage(message: unknown): void {
    const bridge = getBridgeWindow().ReactNativeWebView

    if (typeof bridge?.postMessage !== 'function') {
        return
    }

    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage is the React Native WebView bridge and takes a single string argument with no targetOrigin.
    bridge.postMessage(JSON.stringify(message))
}

function getRequiredBridgeMethod(
    context: OptionsContextType,
): ((...args: unknown[]) => Promise<unknown>) | null {
    const method = context.bgModules.pageInteractions.saveContentEntity
    return typeof method === 'function'
        ? (...args: unknown[]) =>
              Reflect.apply(method, context.bgModules.pageInteractions, args)
        : null
}

async function waitForRequiredBridgeMethod(
    context: OptionsContextType,
): Promise<(...args: unknown[]) => Promise<unknown>> {
    const startedAt = Date.now()

    while (Date.now() - startedAt < REQUIRED_BRIDGE_METHOD_TIMEOUT_MS) {
        const method = getRequiredBridgeMethod(context)
        if (method) {
            return method
        }

        await new Promise<void>((resolve) => {
            window.setTimeout(resolve, REQUIRED_BRIDGE_METHOD_POLL_MS)
        })
    }

    throw new Error('Method not found: pageInteractions.saveContentEntity')
}

function getNativeAuthSession(): AuthSessionPayload | null | undefined {
    const bridgeWindow = getBridgeWindow()
    if (
        Object.prototype.hasOwnProperty.call(
            bridgeWindow,
            '__memexMobileAuthSession',
        )
    ) {
        return bridgeWindow.__memexMobileAuthSession ?? null
    }

    return undefined
}

async function applyNativeAuthSession(
    context: OptionsContextType,
): Promise<void> {
    const authSession = getNativeAuthSession()
    if (authSession === undefined) {
        return
    }

    if (!authSession) {
        return
    }

    const loginResult = await context.bgModules.auth.loginWithToken(authSession)
    const appliedSession = loginResult.session ?? authSession
    postMobileBridgeMessage({
        type: MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE,
        session: appliedSession,
    })
    getBridgeWindow().__memexMobileAuthSession = null
}

function isMobileRpcRequest(value: unknown): value is MobileRpcRequest {
    const request = value as Partial<MobileRpcRequest>
    return (
        request != null &&
        typeof request === 'object' &&
        request.type === 'RPC_REQUEST' &&
        typeof request.id === 'string' &&
        typeof request.moduleName === 'string' &&
        typeof request.methodName === 'string' &&
        Array.isArray(request.args)
    )
}

async function runRpcRequest(
    context: OptionsContextType,
    request: MobileRpcRequest,
): Promise<MobileRpcResponse> {
    const module =
        context.bgModules[
            request.moduleName as keyof OptionsContextType['bgModules']
        ]
    const method =
        module && typeof module === 'object'
            ? Reflect.get(module, request.methodName)
            : undefined

    if (typeof method !== 'function') {
        return {
            type: 'RPC_RESPONSE',
            id: request.id,
            ...serializeRpcError(
                new Error(
                    `Method not found: ${request.moduleName}.${request.methodName}`,
                ),
            ),
        }
    }

    try {
        const result = await Reflect.apply(method, module, request.args)
        return {
            type: 'RPC_RESPONSE',
            id: request.id,
            result,
        }
    } catch (error) {
        return {
            type: 'RPC_RESPONSE',
            id: request.id,
            ...serializeRpcError(error),
        }
    }
}

export const MobileContentScriptBridgePage: FC<{
    context: OptionsContextType
}> = ({ context }) => {
    // Effect: window listener and React Native bridge messages that serve
    // content-script RPC requests from the native app while this page is
    // mounted.
    useEffect(() => {
        let isMounted = true

        const postBridgeError = (error: unknown): void => {
            if (!isMounted) {
                return
            }

            postMobileBridgeMessage({
                type: MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
                error: error instanceof Error ? error.message : String(error),
            })
        }

        const handleNativeMessage = (event: Event): void => {
            const detail = (event as CustomEvent<unknown>).detail
            if (
                !detail ||
                typeof detail !== 'object' ||
                (detail as { type?: unknown }).type !==
                    MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE ||
                !isMobileRpcRequest(
                    (detail as Partial<MobileContentScriptRpcRequestMessage>)
                        .request,
                )
            ) {
                return
            }

            const request = (detail as MobileContentScriptRpcRequestMessage)
                .request

            void runRpcRequest(context, request).then((response) => {
                if (!isMounted) {
                    return
                }

                postMobileBridgeMessage({
                    type: MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
                    response,
                })
            })
        }

        void (async () => {
            try {
                await applyNativeAuthSession(context)
                await waitForRequiredBridgeMethod(context)

                if (!isMounted) {
                    return
                }

                window.addEventListener(
                    MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
                    handleNativeMessage,
                )
                postMobileBridgeMessage({
                    type: MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
                })
            } catch (error) {
                postBridgeError(error)
            }
        })()

        return () => {
            isMounted = false
            window.removeEventListener(
                MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
                handleNativeMessage,
            )
        }
    }, [context])

    return null
}
