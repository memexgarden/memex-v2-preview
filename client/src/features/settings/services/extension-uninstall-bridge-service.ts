import type { ExtensionUninstallBridgeServiceInterface } from './types'

const UNINSTALL_REQUEST_TYPE = 'MEMEX_EXTENSION_UNINSTALL_SELF_REQUEST'
const UNINSTALL_RESPONSE_TYPE = 'MEMEX_EXTENSION_UNINSTALL_SELF_RESPONSE'
const DEFAULT_UNINSTALL_RESPONSE_TIMEOUT_MS = 2000
type ExtensionUninstallResponse =
    | {
          type: typeof UNINSTALL_RESPONSE_TYPE
          requestId: string
          status: 'started'
      }
    | {
          type: typeof UNINSTALL_RESPONSE_TYPE
          requestId: string
          status: 'error'
          message: string
      }
function getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}
function createRequestId(): string {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
        return crypto.randomUUID()
    }
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`
}
export class ExtensionUninstallBridgeService implements ExtensionUninstallBridgeServiceInterface {
    constructor(private readonly window: Window | undefined) {}
    async requestSelfUninstall(options?: {
        timeoutMs?: number
    }): Promise<void> {
        if (!this.window || typeof MessageChannel === 'undefined') {
            throw new Error('Extension uninstall bridge is not available')
        }
        const requestId = createRequestId()
        const channel = new MessageChannel()
        const timeoutMs =
            options?.timeoutMs ?? DEFAULT_UNINSTALL_RESPONSE_TIMEOUT_MS
        await new Promise<void>((resolve, reject) => {
            const timeout = this.window?.setTimeout(() => {
                channel.port1.close()
                reject(
                    new Error(
                        'Installed extension did not respond to uninstall request',
                    ),
                )
            }, timeoutMs)
            channel.port1.onmessage = (event: MessageEvent<unknown>) => {
                const response = event.data as ExtensionUninstallResponse
                if (
                    response?.type !== UNINSTALL_RESPONSE_TYPE ||
                    response.requestId !== requestId
                ) {
                    return
                }
                if (timeout != null) {
                    this.window?.clearTimeout(timeout)
                }
                channel.port1.close()
                if (response.status === 'started') {
                    resolve()
                    return
                }
                reject(new Error(response.message))
            }
            this.window?.postMessage(
                {
                    type: UNINSTALL_REQUEST_TYPE,
                    requestId,
                },
                this.window.location.origin,
                [channel.port2],
            )
        })
    }
    setupSelfUninstallBridge(uninstallSelf: () => Promise<void>): () => void {
        if (!this.window) {
            throw new Error('Extension uninstall bridge is not available')
        }
        const handleMessage = (event: MessageEvent<unknown>) => {
            if (event.source !== this.window) {
                return
            }
            const request = event.data as
                | {
                      type?: unknown
                      requestId?: unknown
                  }
                | undefined
            if (
                request?.type !== UNINSTALL_REQUEST_TYPE ||
                typeof request.requestId !== 'string'
            ) {
                return
            }
            const responsePort = event.ports[0]
            if (!responsePort) {
                return
            }
            try {
                void uninstallSelf().catch((error) => {
                    console.error(
                        'Memex extension self-uninstall request failed:',
                        error,
                    )
                })
                const startedResponse: ExtensionUninstallResponse = {
                    type: UNINSTALL_RESPONSE_TYPE,
                    requestId: request.requestId,
                    status: 'started',
                }
                // oxlint-disable-next-line unicorn/require-post-message-target-origin -- MessagePort.postMessage takes no targetOrigin
                responsePort.postMessage(startedResponse)
            } catch (error) {
                const errorResponse: ExtensionUninstallResponse = {
                    type: UNINSTALL_RESPONSE_TYPE,
                    requestId: request.requestId,
                    status: 'error',
                    message: getErrorMessage(error),
                }
                // oxlint-disable-next-line unicorn/require-post-message-target-origin -- MessagePort.postMessage takes no targetOrigin
                responsePort.postMessage(errorResponse)
            } finally {
                responsePort.close()
            }
        }
        this.window.addEventListener('message', handleMessage)
        return () => this.window?.removeEventListener('message', handleMessage)
    }
}
