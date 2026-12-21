import type { McpAppConnection } from '../types'
import type { McpAppSessionServiceInterface } from './types'

export type { McpAppConnection } from '../types'

export function getMcpAppConnection(): McpAppConnection | null {
    if (typeof window === 'undefined' || window.parent === window) {
        return null
    }
    const params = new URLSearchParams(window.location.search)
    const frameNamePrefix = 'memex-mcp-app:'
    let connection: McpAppConnection
    if (params.get('mcpApp') === '1') {
        connection = {
            parentOrigin: params.get('parentOrigin') ?? '',
            nonce: params.get('nonce') ?? '',
        }
    } else if (window.name.startsWith(frameNamePrefix)) {
        connection = JSON.parse(window.name.slice(frameNamePrefix.length))
    } else {
        return null
    }
    if (
        connection.parentOrigin !== window.location.origin ||
        window.parent.location.origin !== window.location.origin ||
        !/^[a-f0-9-]{36}$/i.test(connection.nonce)
    ) {
        throw new Error('Invalid Memex app connection')
    }
    return connection
}
export class McpAppSessionService implements McpAppSessionServiceInterface {
    constructor(private connection: McpAppConnection) {
        window.name = `memex-mcp-app:${JSON.stringify(connection)}`
    }
    confirmAccount(currentUserId: string | null): Promise<void> {
        return new Promise((resolve, reject) => {
            const cleanup = () => {
                window.clearTimeout(timeout)
                window.removeEventListener('message', handleMessage)
            }
            const handleMessage = (event: MessageEvent) => {
                if (
                    event.source !== window.parent ||
                    event.origin !== this.connection.parentOrigin ||
                    event.data?.type !== 'MEMEX_MCP_APP_SESSION' ||
                    event.data?.nonce !== this.connection.nonce
                ) {
                    return
                }
                cleanup()
                if (!currentUserId || event.data.userId !== currentUserId) {
                    reject(new Error('Memex app session account mismatch'))
                    return
                }
                resolve()
            }
            const timeout = window.setTimeout(() => {
                cleanup()
                reject(new Error('Memex app sign-in timed out'))
            }, 30000)
            window.addEventListener('message', handleMessage)
            window.parent.postMessage(
                {
                    type: 'MEMEX_MCP_APP_READY',
                    nonce: this.connection.nonce,
                },
                this.connection.parentOrigin,
            )
        })
    }
    notify(
        type: 'MEMEX_MCP_APP_AUTHENTICATED' | 'MEMEX_MCP_APP_AUTH_ERROR',
    ): void {
        window.parent.postMessage(
            {
                type,
                nonce: this.connection.nonce,
            },
            this.connection.parentOrigin,
        )
    }
}
