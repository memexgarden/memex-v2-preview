import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

/**
 * A minimal Chrome DevTools Protocol client for what the e2e engine does not
 * offer on an extension browser: listing targets (the extension's service
 * worker, its pages) and navigating a tab to a `chrome-extension://` URL,
 * which `browser.goto` refuses by policy. Scenarios never call these
 * directly; they go through `testing/e2e/extension/helpers.ts`.
 */

export interface CdpTargetInfo {
    id: string
    type: 'page' | 'service_worker' | 'background_page' | 'iframe' | string
    title: string
    url: string
    webSocketDebuggerUrl: string
}

export interface DevToolsEndpoint {
    port: number
    /** The browser-level WebSocket URL. */
    browserWebSocketUrl: string
}

/**
 * Chrome writes `DevToolsActivePort` into the profile directory when it
 * starts with `--remote-debugging-port=0`: the port, then the browser path.
 */
export async function readDevToolsEndpoint(
    profileDir: string,
): Promise<DevToolsEndpoint | null> {
    let text: string
    try {
        text = await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8')
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            return null
        }
        throw error
    }
    const [portLine, pathLine] = text.split('\n').map((line) => line.trim())
    const port = Number(portLine)
    if (!Number.isInteger(port) || port <= 0 || !pathLine) {
        return null
    }
    return {
        port,
        browserWebSocketUrl: `ws://127.0.0.1:${port}${pathLine}`,
    }
}

export async function listTargets(port: number): Promise<CdpTargetInfo[]> {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`)
    if (!response.ok) {
        throw new Error(`DevTools /json/list answered HTTP ${response.status}`)
    }
    return (await response.json()) as CdpTargetInfo[]
}

export async function closeTarget(port: number, id: string): Promise<void> {
    const response = await fetch(`http://127.0.0.1:${port}/json/close/${id}`)
    if (!response.ok) {
        throw new Error(`DevTools /json/close answered HTTP ${response.status}`)
    }
}

/** Sends one command over a target's own WebSocket and returns its result. */
export async function cdpSend<T = unknown>(
    webSocketUrl: string,
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 15_000,
): Promise<T> {
    const socket = new WebSocket(webSocketUrl)
    try {
        await new Promise<void>((resolve, reject) => {
            socket.addEventListener('open', () => resolve(), { once: true })
            socket.addEventListener(
                'error',
                () => reject(new Error(`CDP socket ${webSocketUrl} failed`)),
                { once: true },
            )
        })
        const id = 1
        const result = new Promise<T>((resolve, reject) => {
            const timer = setTimeout(
                () => reject(new Error(`CDP ${method} timed out`)),
                timeoutMs,
            )
            socket.addEventListener('message', (event) => {
                const message = JSON.parse(String(event.data)) as {
                    id?: number
                    result?: T
                    error?: { message: string }
                }
                if (message.id !== id) {
                    return
                }
                clearTimeout(timer)
                if (message.error) {
                    reject(new Error(`CDP ${method}: ${message.error.message}`))
                } else {
                    resolve(message.result as T)
                }
            })
        })
        socket.send(JSON.stringify({ id, method, params }))
        return await result
    } finally {
        socket.close()
    }
}

/** Polls `read` until it returns a value or the deadline passes. */
export async function waitFor<T>(
    label: string,
    read: () => Promise<T | null | undefined>,
    timeoutMs: number,
    intervalMs = 200,
): Promise<T> {
    const deadline = Date.now() + timeoutMs
    let lastError: unknown
    while (Date.now() < deadline) {
        try {
            const value = await read()
            if (value !== null && value !== undefined) {
                return value
            }
        } catch (error) {
            lastError = error
        }
        await sleep(intervalMs)
    }
    const reason =
        lastError instanceof Error ? ` (last error: ${lastError.message})` : ''
    throw new Error(
        `Timed out after ${timeoutMs} ms waiting for ${label}${reason}`,
    )
}

/**
 * A DevTools session that stays open over several commands, for state that
 * lives only as long as the session does (network emulation) or needs a
 * domain enabled first. Close it to end that state.
 */
export class CdpConnection {
    private nextId = 1

    private constructor(private readonly socket: WebSocket) {}

    static async open(webSocketUrl: string): Promise<CdpConnection> {
        const socket = new WebSocket(webSocketUrl)
        await new Promise<void>((resolve, reject) => {
            socket.addEventListener('open', () => resolve(), { once: true })
            socket.addEventListener(
                'error',
                () => reject(new Error(`CDP socket ${webSocketUrl} failed`)),
                { once: true },
            )
        })
        return new CdpConnection(socket)
    }

    onRequest(listener: (url: string) => void): void {
        this.socket.addEventListener('message', (event: MessageEvent) => {
            const message = JSON.parse(String(event.data))
            if (
                message.method === 'Network.requestWillBeSent' &&
                message.params.request.method === 'POST'
            ) {
                listener(message.params.request.url)
            }
        })
    }

    send<T = unknown>(
        method: string,
        params: Record<string, unknown> = {},
        timeoutMs = 15_000,
    ): Promise<T> {
        const id = this.nextId++
        return new Promise<T>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.socket.removeEventListener('message', onMessage)
                reject(new Error(`CDP ${method} timed out`))
            }, timeoutMs)
            const onMessage = (event: MessageEvent) => {
                const message = JSON.parse(String(event.data)) as {
                    id?: number
                    result?: T
                    error?: { message: string }
                }
                if (message.id !== id) {
                    return
                }
                clearTimeout(timer)
                this.socket.removeEventListener('message', onMessage)
                if (message.error) {
                    reject(new Error(`CDP ${method}: ${message.error.message}`))
                } else {
                    resolve(message.result as T)
                }
            }
            this.socket.addEventListener('message', onMessage)
            this.socket.send(JSON.stringify({ id, method, params }))
        })
    }

    close(): void {
        this.socket.close()
    }
}
