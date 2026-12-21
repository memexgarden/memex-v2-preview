import { Button } from '@/features/core/ui/coss/button'
import { Alert } from '@/features/core/ui/coss/alert'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type { AuthServiceInterface } from '@app/common/features/auth/services/types'
import {
    MEMEX_EXTENSION_PAIRING_MESSAGE,
    MEMEX_EXTENSION_PAIRING_REQUEST_ELEMENT_PREFIX,
    MEMEX_EXTENSION_PAIRING_REQUEST_EVENT,
    MEMEX_EXTENSION_PAIRING_RESPONSE_ELEMENT_PREFIX,
    MEMEX_EXTENSION_PAIRING_RESPONSE_EVENT,
} from '@app/common/features/self-hosting/pairing'
import { ExtensionPairingPageLogic } from '../ui/extension-pairing-page-logic'
import { useLogic } from '@/features/core/logic/use-logic'
import { useUIContext } from '@/ui-scripts/context-provider'
import type { ExtensionPairingServiceInterface } from '../types'
async function connectExtensionPairing({
    request,
    auth,
    extensionPairing,
    setPairingState,
    setError,
}: {
    request: ExtensionPairingPageLogic['request']
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
    extensionPairing: ExtensionPairingServiceInterface
    setPairingState: ExtensionPairingPageLogic['setPairingState']
    setError: ExtensionPairingPageLogic['setError']
}) {
    setPairingState('connecting')
    setError(null)
    try {
        if (
            !request.runtime ||
            request.nonce.length < 32 ||
            request.instanceId !== request.runtime.instanceId
        ) {
            throw new Error('This pairing link is invalid or expired')
        }
        const session = await auth.refreshIdToken()
        const pairing = await extensionPairing.createCode({
            publicOrigin: request.runtime.publicOrigin,
            extensionId: request.runtime.extensionId,
            instanceId: request.instanceId,
            nonce: request.nonce,
            session,
        })
        const extensionResponse = await sendPairingRequestToExtension({
            type: MEMEX_EXTENSION_PAIRING_MESSAGE,
            instanceId: request.instanceId,
            nonce: request.nonce,
            code: pairing.code,
        })
        if (extensionResponse?.status !== 'success') {
            throw new Error(
                extensionResponse?.message ??
                    'The extension did not accept the pairing request',
            )
        }
        setPairingState('connected')
    } catch (caught) {
        setPairingState('error')
        setError(caught instanceof Error ? caught.message : String(caught))
    }
}
export function ExtensionPairingPage(props: {
    auth: Pick<AuthServiceInterface, 'refreshIdToken'>
}) {
    const { services } = useUIContext()
    const { logic, state: viewState } = useLogic({
        LogicClass: ExtensionPairingPageLogic,
        deps: {},
    })
    const { state, error } = viewState
    const { setPairingState, setError } = logic
    const request = logic.request
    const connect = () =>
        connectExtensionPairing({
            request,
            auth: props.auth,
            extensionPairing: services.extensionPairing,
            setPairingState,
            setError,
        })
    return (
        <main className={'min-h-screen grid p-6 bg-background text-foreground'}>
            <>
                {
                    <div className={'w-full max-w-105'}>
                        <>
                            <span className={'text-sm'}>Memex</span>
                            <h1 className={'text-sm'}>
                                Connect browser extension
                            </h1>
                            <p
                                className={cn(
                                    'text-sm',
                                    'text-muted-foreground',
                                )}
                            >
                                Authorize the installed extension to use this
                                Memex server.
                            </p>
                            {state === 'connected' ? (
                                <Alert
                                    className={'mt-3.5'}
                                    role={'status'}
                                    variant={'success'}
                                >
                                    <>
                                        Extension connected. You can close this
                                        tab.
                                    </>
                                </Alert>
                            ) : (
                                <Button
                                    disabled={state === 'connecting'}
                                    onClick={() => void connect()}
                                    className={'w-full'}
                                    variant={'default'}
                                >
                                    <>
                                        {state === 'connecting'
                                            ? 'Connecting…'
                                            : 'Connect extension'}
                                    </>
                                </Button>
                            )}
                            {error ? (
                                <Alert
                                    className={'mt-3.5'}
                                    role={'alert'}
                                    variant={'error'}
                                >
                                    <>{error}</>
                                </Alert>
                            ) : null}
                        </>
                    </div>
                }
            </>
        </main>
    )
}
function sendPairingRequestToExtension(message: {
    type: typeof MEMEX_EXTENSION_PAIRING_MESSAGE
    instanceId: string
    nonce: string
    code: string
}): Promise<{
    status?: string
    message?: string
}> {
    return new Promise((resolve, reject) => {
        const requestId = crypto.randomUUID()
        const responseElementId =
            MEMEX_EXTENSION_PAIRING_RESPONSE_ELEMENT_PREFIX + requestId
        const cleanup = () => {
            window.clearTimeout(timeout)
            window.removeEventListener(
                MEMEX_EXTENSION_PAIRING_RESPONSE_EVENT,
                handleResponse,
            )
            document.getElementById(responseElementId)?.remove()
        }
        const handleResponse = () => {
            const element = document.getElementById(responseElementId)
            if (!element) return
            try {
                const response = JSON.parse(element.textContent ?? '') as {
                    status?: string
                    message?: string
                }
                cleanup()
                resolve(response)
            } catch {
                cleanup()
                reject(new Error('The extension returned an invalid response'))
            }
        }
        const timeout = window.setTimeout(() => {
            cleanup()
            reject(
                new Error(
                    'The Memex extension did not respond. Check that it is installed and enabled.',
                ),
            )
        }, 10_000)
        window.addEventListener(
            MEMEX_EXTENSION_PAIRING_RESPONSE_EVENT,
            handleResponse,
        )
        const requestElement = document.createElement('meta')
        requestElement.id =
            MEMEX_EXTENSION_PAIRING_REQUEST_ELEMENT_PREFIX + requestId
        requestElement.textContent = JSON.stringify(message)
        document.documentElement.appendChild(requestElement)
        window.dispatchEvent(new Event(MEMEX_EXTENSION_PAIRING_REQUEST_EVENT))
        window.setTimeout(() => requestElement.remove(), 0)
    })
}
