import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { ProcessExecutor, RuntimeProcessHandle } from './process-executor'
import { getRecord, getString } from '../adapters/provider-runtime-adapter'

// MSP requires UUIDv7 command IDs, independently of JSON-RPC request IDs.
export function museCommandId(): string {
    const bytes = randomBytes(16)
    bytes.writeUIntBE(Date.now(), 0, 6)
    bytes[6] = (bytes[6] & 0x0f) | 0x70
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = bytes.toString('hex')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export const MUSE_AUTH_FILE = '.config/muse/auth.json'

export function museEnvironment(nativeHome: string): Record<string, string> {
    return {
        HOME: nativeHome,
        XDG_CONFIG_HOME: join(nativeHome, '.config'),
        XDG_DATA_HOME: join(nativeHome, '.local/share'),
        MUSE_AUTH_PATH: join(nativeHome, MUSE_AUTH_FILE),
        // Keep hosted credentials scoped to the disposable home on every OS.
        TBH_CREDENTIAL_BACKEND: 'file',
        MUSE_NO_AUTO_UPDATE: '1',
        MUSE_LOGIN: '0',
        BROWSER: 'true',
    }
}

export function museRequest(id: string, method: string, params: unknown) {
    return { jsonrpc: '2.0', id, method, params }
}

export function museInitialize() {
    return museRequest('initialize', 'initialize', {
        clientInfo: { name: 'memex_provider_runtime', version: '0.0.1' },
        capabilities: {
            experimentalApi: true,
            requestedCapabilities: ['sessionMcp'],
            userInputDialogs: false,
        },
    })
}

type PendingReply = {
    resolve: (result: Record<string, unknown>) => void
    reject: (error: Error) => void
}

/** Native MSP over stdio. The login coordinator stores the CLI home as an encrypted credential bundle. */
export class MuseHost {
    private readonly requests = new Map<string, PendingReply>()
    private readonly notifications = new Map<string, Set<PendingReply>>()
    private readonly reader: Promise<void>
    private stopped = false

    private constructor(private readonly handle: RuntimeProcessHandle) {
        this.reader = this.read()
    }

    static async open(params: {
        processes: ProcessExecutor
        command: string
        nativeHome: string
        apiKey?: string
        signal?: AbortSignal
        readOnly?: boolean
        onProcess?: (handle: RuntimeProcessHandle) => void
    }): Promise<MuseHost> {
        const handle = await params.processes.start({
            command: params.command,
            args: [
                'serve',
                '--provider',
                'meta',
                ...(params.readOnly
                    ? ['--no-session-log', '--disable-shell', '--disable-write']
                    : []),
            ],
            cwd: params.nativeHome,
            env: museEnvironment(params.nativeHome),
            secretEnv: params.apiKey ? { META_API_KEY: params.apiKey } : {},
            signal: params.signal,
        })
        params.onProcess?.(handle)
        const host = new MuseHost(handle)
        try {
            const initialize = museInitialize()
            await host.request(
                initialize.method,
                initialize.params,
                initialize.id,
            )
            handle.write({ jsonrpc: '2.0', method: 'initialized' })
            return host
        } catch (error) {
            await host.close()
            throw error
        }
    }

    async request(
        method: string,
        params: unknown = {},
        id = museCommandId(),
    ): Promise<Record<string, unknown>> {
        if (this.stopped) throw new Error('Muse Code session host stopped')
        const reply = new Promise<Record<string, unknown>>(
            (resolve, reject) => {
                this.requests.set(id, { resolve, reject })
                this.handle.write(museRequest(id, method, params))
            },
        )
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
            return await Promise.race([
                reply,
                new Promise<never>((_resolve, reject) => {
                    timer = setTimeout(
                        () => reject(new Error(`Muse ${method} timed out`)),
                        20_000,
                    )
                    timer.unref()
                }),
            ])
        } finally {
            if (timer) clearTimeout(timer)
            this.requests.delete(id)
        }
    }

    async loginDevice(
        onVerification: (details: {
            verificationUrl: string
            userCode: string
        }) => void,
    ): Promise<void> {
        // Enroll before loginStart: completion may precede its response.
        const completed = this.waitForNotification('account/loginCompleted')
        void completed.catch(() => undefined)
        const result = await this.request('account/loginStart', {
            type: 'deviceCode',
        })
        const verificationUrl = getString(result, 'verificationUrl')
        const userCode = getString(result, 'userCode')
        if (
            !verificationUrl ||
            !userCode ||
            new URL(verificationUrl).protocol !== 'https:'
        )
            throw new Error('Muse returned an invalid device sign-in response')
        onVerification({ verificationUrl, userCode })
        const outcome = await completed
        if (outcome.outcome !== 'granted')
            throw new Error(
                getString(outcome, 'message') ??
                    `Muse sign-in ${String(outcome.outcome)}`,
            )
        const account = await this.request('account/read')
        if (account.state !== 'accountLogin')
            throw new Error(
                'Muse subscription login did not establish a browser session',
            )
    }

    async waitForNotification(
        method: string,
    ): Promise<Record<string, unknown>> {
        if (this.stopped) throw new Error('Muse Code session host stopped')
        return new Promise((resolve, reject) => {
            const listeners = this.notifications.get(method) ?? new Set()
            listeners.add({ resolve, reject })
            this.notifications.set(method, listeners)
        })
    }

    async close(): Promise<void> {
        this.handle.cancel()
        await this.handle.wait()
        await this.reader
    }

    private async read(): Promise<void> {
        try {
            for await (const output of this.handle.output) {
                if (output.channel !== 'stdout') continue
                let value: unknown
                try {
                    value = JSON.parse(output.line)
                } catch {
                    continue
                }
                const frame = getRecord(value)
                const pending =
                    typeof frame.id === 'string'
                        ? this.requests.get(frame.id)
                        : undefined
                if (pending) {
                    this.requests.delete(frame.id as string)
                    const error = getRecord(frame.error)
                    if (frame.error) {
                        pending.reject(
                            new Error(
                                error.code === -32601
                                    ? 'This Muse Code runtime does not support the requested session API. Upgrade Muse Code.'
                                    : (getString(error, 'message') ??
                                          'Muse rejected the session request'),
                            ),
                        )
                    } else {
                        pending.resolve(getRecord(frame.result))
                    }
                }
                const method = getString(frame, 'method')
                if (method) {
                    for (const listener of this.notifications.get(method) ?? [])
                        listener.resolve(getRecord(frame.params))
                    this.notifications.delete(method)
                }
            }
        } finally {
            this.stopped = true
            const error = new Error('Muse Code session host stopped')
            for (const pending of this.requests.values()) pending.reject(error)
            for (const listeners of this.notifications.values())
                for (const listener of listeners) listener.reject(error)
            this.requests.clear()
            this.notifications.clear()
        }
    }
}
