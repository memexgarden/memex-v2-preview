import {
    MEMEX_EXTENSION_COMMAND_ORIGIN_CHECK_MESSAGE,
    type MemexExtensionCommandOriginCheckResponse,
} from '@app/common/features/web-extension-api/command-bridge-protocol'
import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'

type RuntimeMessageListener = Parameters<
    typeof chrome.runtime.onMessage.addListener
>[0]

type ConfiguredOriginCheck = (url: string | undefined) => boolean
// Other runtimes have no configured extension origins.
let checkConfiguredOrigin: ConfiguredOriginCheck = () => false

/**
 * True when Chrome reports that a runtime message comes from this extension's
 * content script in the top frame of a configured Memex instance. The page
 * cannot set any of these sender fields.
 */
export function isExtensionCommandBridgeSender(
    sender: chrome.runtime.MessageSender,
    runtimeId: string,
): boolean {
    return (
        sender.id === runtimeId &&
        sender.frameId === 0 &&
        checkConfiguredOrigin(sender.origin ?? sender.url)
    )
}

type CommandBridgeErrorHandling = Pick<
    ErrorHandlingServiceInterface,
    'captureError'
>

let errorHandling: CommandBridgeErrorHandling | null = null
const pendingErrors: unknown[] = []

function captureOriginCheckError(error: unknown): void {
    if (!errorHandling) {
        pendingErrors.push(error)
        return
    }
    errorHandling.captureError(error, {
        context: 'extension-command-bridge:origin-check',
        errorClass: 'red',
    })
}

/**
 * Connects the origin check to the error system once the background services
 * exist, and reports failures that happened before.
 */
export function setExtensionCommandBridgeErrorHandling(
    value: CommandBridgeErrorHandling,
): void {
    errorHandling = value
    for (const error of pendingErrors.splice(0)) {
        captureOriginCheckError(error)
    }
}

/**
 * Answers the content script's question whether its page is a configured
 * Memex instance, so the content script announces the command bridge only
 * there. Register it in the service worker's first turn, so the page load
 * that wakes the worker still gets an answer.
 */
export function setupExtensionCommandBridgeOriginCheck({
    runtime,
    isConfiguredExternalOriginSync,
    loadOriginCheck,
}: {
    runtime: typeof chrome.runtime
    isConfiguredExternalOriginSync: ConfiguredOriginCheck
    loadOriginCheck: () => Promise<{
        isConfiguredExternalOrigin: (
            url: string | undefined,
        ) => Promise<boolean>
    }>
}): () => void {
    checkConfiguredOrigin = isConfiguredExternalOriginSync
    const listener: RuntimeMessageListener = (
        message,
        sender,
        sendResponse,
    ) => {
        if (message?.type !== MEMEX_EXTENSION_COMMAND_ORIGIN_CHECK_MESSAGE) {
            return false
        }
        const respond = (response: MemexExtensionCommandOriginCheckResponse) =>
            sendResponse(response)
        if (sender.id !== runtime.id || sender.frameId !== 0) {
            respond({ isConfiguredInstance: false })
            return false
        }
        void loadOriginCheck()
            .then(({ isConfiguredExternalOrigin }) =>
                isConfiguredExternalOrigin(sender.origin ?? sender.url),
            )
            .then((isConfiguredInstance) => respond({ isConfiguredInstance }))
            .catch((error: unknown) => {
                captureOriginCheckError(error)
                // The content script reports a failed check as an error.
                sendResponse(undefined)
            })
        return true
    }
    runtime.onMessage.addListener(listener)
    return () => runtime.onMessage.removeListener(listener)
}
