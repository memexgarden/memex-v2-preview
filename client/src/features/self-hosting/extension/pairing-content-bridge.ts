import {
    MEMEX_EXTENSION_PAIRING_REQUEST_ELEMENT_PREFIX,
    MEMEX_EXTENSION_PAIRING_REQUEST_EVENT,
    MEMEX_EXTENSION_PAIRING_RESPONSE_ELEMENT_PREFIX,
    MEMEX_EXTENSION_PAIRING_RESPONSE_EVENT,
    MEMEX_EXTENSION_PAIRING_MESSAGE,
} from '@app/common/features/self-hosting/pairing-protocol'

const REQUEST_ID_PATTERN = /^[a-f0-9-]{36}$/
const INSTANCE_ID_PATTERN = /^[a-f0-9-]{36}$/

interface PairingMessage {
    type: typeof MEMEX_EXTENSION_PAIRING_MESSAGE
    instanceId: string
    nonce: string
    code: string
}

export function setupSelfHostedPairingContentBridge(): () => void {
    const handleRequest = () => {
        if (
            window.top !== window ||
            window.location.pathname !== '/auth/extension-pairing'
        ) {
            return
        }
        const requestElement = document.querySelector<HTMLElement>(
            `[id^="${MEMEX_EXTENSION_PAIRING_REQUEST_ELEMENT_PREFIX}"]`,
        )
        if (!requestElement) return
        const requestId = requestElement.id.slice(
            MEMEX_EXTENSION_PAIRING_REQUEST_ELEMENT_PREFIX.length,
        )
        const rawMessage = requestElement.textContent ?? ''
        requestElement.remove()
        if (!REQUEST_ID_PATTERN.test(requestId)) return

        void (async () => {
            try {
                const message = parsePairingMessage(rawMessage)
                const response = (await chrome.runtime.sendMessage(message)) as
                    | { status?: string; message?: string }
                    | undefined
                publishResponse(requestId, response ?? { status: 'error' })
            } catch (error) {
                publishResponse(requestId, {
                    status: 'error',
                    message:
                        error instanceof Error ? error.message : String(error),
                })
            }
        })()
    }

    window.addEventListener(
        MEMEX_EXTENSION_PAIRING_REQUEST_EVENT,
        handleRequest,
    )
    return () =>
        window.removeEventListener(
            MEMEX_EXTENSION_PAIRING_REQUEST_EVENT,
            handleRequest,
        )
}

function parsePairingMessage(rawMessage: string): PairingMessage {
    if (rawMessage.length > 1_024) {
        throw new Error('Pairing request is too large')
    }
    const value: unknown = JSON.parse(rawMessage)
    if (
        !value ||
        typeof value !== 'object' ||
        !('type' in value) ||
        value.type !== MEMEX_EXTENSION_PAIRING_MESSAGE ||
        !('instanceId' in value) ||
        typeof value.instanceId !== 'string' ||
        !INSTANCE_ID_PATTERN.test(value.instanceId) ||
        !('nonce' in value) ||
        typeof value.nonce !== 'string' ||
        value.nonce.length < 32 ||
        value.nonce.length > 256 ||
        !('code' in value) ||
        typeof value.code !== 'string' ||
        value.code.length < 32 ||
        value.code.length > 512
    ) {
        throw new Error('Invalid pairing request')
    }
    return value as PairingMessage
}

function publishResponse(
    requestId: string,
    response: { status?: string; message?: string },
): void {
    const element = document.createElement('meta')
    element.id = `${MEMEX_EXTENSION_PAIRING_RESPONSE_ELEMENT_PREFIX}${requestId}`
    element.textContent = JSON.stringify(response)
    document.documentElement.appendChild(element)
    window.dispatchEvent(new Event(MEMEX_EXTENSION_PAIRING_RESPONSE_EVENT))
    window.setTimeout(() => element.remove(), 1_000)
}
