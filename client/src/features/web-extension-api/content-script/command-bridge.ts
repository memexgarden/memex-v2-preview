import {
    MEMEX_EXTENSION_COMMAND_ORIGIN_CHECK_MESSAGE,
    MEMEX_EXTENSION_COMMAND_READY_ELEMENT_ID,
    MEMEX_EXTENSION_COMMAND_READY_EVENT,
    MEMEX_EXTENSION_COMMAND_REQUEST_ELEMENT_PREFIX,
    MEMEX_EXTENSION_COMMAND_REQUEST_EVENT,
    MEMEX_EXTENSION_COMMAND_REQUEST_ID_PATTERN,
    MEMEX_EXTENSION_COMMAND_REQUEST_MAX_LENGTH,
    MEMEX_EXTENSION_COMMAND_RESPONSE_ELEMENT_PREFIX,
    MEMEX_EXTENSION_COMMAND_RESPONSE_EVENT,
    memexExtensionCommandOriginCheckResponseSchema,
    memexExtensionCommandResponseSchema,
    memexExtensionCommandSchema,
    type MemexExtensionCommandResponse,
} from '@app/common/features/web-extension-api/command-bridge-protocol'

/**
 * Relays allowlisted commands from a Memex web app page to the background.
 * It runs in the top frame only and relays only after the background confirms
 * that the page's origin is a configured Memex instance. The page never
 * reaches `chrome.runtime`; the content script forwards only the parsed
 * command fields.
 */
export function setupExtensionCommandContentBridge(params: {
    runtime: Pick<typeof chrome.runtime, 'sendMessage'>
    onError(error: unknown): void
}): () => void {
    if (window.top !== window) {
        return () => undefined
    }

    let isReady = false
    let isDisposed = false

    const handleRequest = () => {
        if (!isReady) return
        const requestElements = document.querySelectorAll<HTMLElement>(
            `[id^="${MEMEX_EXTENSION_COMMAND_REQUEST_ELEMENT_PREFIX}"]`,
        )
        for (const requestElement of requestElements) {
            const requestId = requestElement.id.slice(
                MEMEX_EXTENSION_COMMAND_REQUEST_ELEMENT_PREFIX.length,
            )
            const rawCommand = requestElement.textContent ?? ''
            requestElement.remove()
            if (!MEMEX_EXTENSION_COMMAND_REQUEST_ID_PATTERN.test(requestId)) {
                continue
            }
            void relayCommand(rawCommand).then((response) =>
                publishResponse(requestId, response),
            )
        }
    }

    const relayCommand = async (
        rawCommand: string,
    ): Promise<MemexExtensionCommandResponse> => {
        if (rawCommand.length > MEMEX_EXTENSION_COMMAND_REQUEST_MAX_LENGTH) {
            return { status: 'error', message: 'Memex command is too large' }
        }
        let command: unknown
        try {
            command = JSON.parse(rawCommand)
        } catch {
            return { status: 'error', message: 'Memex command is not valid' }
        }
        const parsedCommand = memexExtensionCommandSchema.safeParse(command)
        if (!parsedCommand.success) {
            return {
                status: 'error',
                message:
                    'This Memex extension does not support the command. Update the extension.',
            }
        }
        try {
            const response = memexExtensionCommandResponseSchema.safeParse(
                await params.runtime.sendMessage(parsedCommand.data),
            )
            if (!response.success) {
                return {
                    status: 'error',
                    message: 'The Memex extension did not answer the command',
                }
            }
            return response.data
        } catch (error) {
            return {
                status: 'error',
                message: error instanceof Error ? error.message : String(error),
            }
        }
    }

    const announceReady = () => {
        if (!document.getElementById(MEMEX_EXTENSION_COMMAND_READY_ELEMENT_ID)) {
            const element = document.createElement('meta')
            element.id = MEMEX_EXTENSION_COMMAND_READY_ELEMENT_ID
            document.documentElement.appendChild(element)
        }
        window.dispatchEvent(new Event(MEMEX_EXTENSION_COMMAND_READY_EVENT))
    }

    window.addEventListener(MEMEX_EXTENSION_COMMAND_REQUEST_EVENT, handleRequest)

    void (async () => {
        try {
            const response =
                memexExtensionCommandOriginCheckResponseSchema.parse(
                    await params.runtime.sendMessage({
                        type: MEMEX_EXTENSION_COMMAND_ORIGIN_CHECK_MESSAGE,
                    }),
                )
            if (isDisposed || !response.isConfiguredInstance) return
            isReady = true
            announceReady()
        } catch (error) {
            if (!isDisposed) params.onError(error)
        }
    })()

    return () => {
        isDisposed = true
        isReady = false
        window.removeEventListener(
            MEMEX_EXTENSION_COMMAND_REQUEST_EVENT,
            handleRequest,
        )
        document.getElementById(MEMEX_EXTENSION_COMMAND_READY_ELEMENT_ID)?.remove()
    }
}

function publishResponse(
    requestId: string,
    response: MemexExtensionCommandResponse,
): void {
    const element = document.createElement('meta')
    element.id = `${MEMEX_EXTENSION_COMMAND_RESPONSE_ELEMENT_PREFIX}${requestId}`
    element.textContent = JSON.stringify(response)
    document.documentElement.appendChild(element)
    window.dispatchEvent(new Event(MEMEX_EXTENSION_COMMAND_RESPONSE_EVENT))
    window.setTimeout(() => element.remove(), 1_000)
}
