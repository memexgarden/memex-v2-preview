import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type {
    AiRuntimeCapabilitySnapshot,
    AiRuntimeConnection,
    AiRuntimeProvider,
} from '../types'
import { aiRuntimeProviderSupportsSubscription } from '../common-runtime-values'
import type {
    ProcessExecutor,
    RuntimeProcessHandle,
} from '../execution/process-executor'
import {
    captureMuseCredential,
    serializeNativeHome,
} from '../state/native-home-bundle'
import { AiRuntimeStorage } from '../storage/ai-runtime-storage'
import { MuseHost } from '../execution/muse-host'

export interface SubscriptionAuthCeremony {
    id: string
    userId: string
    provider: AiRuntimeProvider
    status:
        | 'pending'
        | 'waiting_for_user'
        | 'completed'
        | 'failed'
        | 'cancelled'
        | 'expired'
    verificationUrl?: string
    userCode?: string
    instructions?: string
    createdAt: string
    updatedAt: string
    expiresAt: string
    connection?: AiRuntimeConnection
    error?: string
}

type CeremonyListener = (ceremony: SubscriptionAuthCeremony) => void

const SUBSCRIPTION_AUTH_TTL_MS = 15 * 60_000

export function isTerminalCeremony(
    ceremony: SubscriptionAuthCeremony,
): boolean {
    return ['completed', 'failed', 'cancelled', 'expired'].includes(
        ceremony.status,
    )
}

const ANSI_ESCAPE_SEQUENCE = new RegExp(
    `${String.fromCharCode(0x1b)}\\[[0-?]*[ -/]*[@-~]`,
    'g',
)
const ANSI_OSC_SEQUENCE = new RegExp(
    `${String.fromCharCode(0x1b)}\\][^${String.fromCharCode(0x07)}]*(?:${String.fromCharCode(0x07)}|${String.fromCharCode(0x1b)}\\\\)`,
    'g',
)

function stripAnsiEscapeSequences(value: string): string {
    return value
        .replace(ANSI_OSC_SEQUENCE, '')
        .replace(ANSI_ESCAPE_SEQUENCE, '')
}

function extractDeviceUserCode(line: string): string | undefined {
    const text = line.replace(/https?:\/\/\S+/g, '')
    const hyphenatedCode = text.match(
        /\b([A-Z0-9]{3,}(?:-[A-Z0-9]{3,})+)\b/,
    )?.[1]
    if (hyphenatedCode) return hyphenatedCode

    return text.match(/\b(?:user\s+code|code)\s*[:=]\s*([A-Z0-9]{4,})\b/i)?.[1]
}

export class SubscriptionAuthCoordinator {
    private readonly ceremonies = new Map<string, SubscriptionAuthCeremony>()
    private readonly processes = new Map<string, RuntimeProcessHandle>()
    private readonly savingCredentials = new Set<string>()
    private readonly listeners = new Map<string, Set<CeremonyListener>>()
    private readonly expirationTimers = new Map<string, NodeJS.Timeout>()

    constructor(
        private readonly processExecutor: ProcessExecutor,
        private readonly storage: AiRuntimeStorage,
        private readonly commands: Record<AiRuntimeProvider, string>,
        private readonly capabilities: Record<
            AiRuntimeProvider,
            AiRuntimeCapabilitySnapshot
        >,
    ) {}

    hasActiveCeremonies(): boolean {
        if (this.processes.size > 0) return true
        for (const ceremony of this.ceremonies.values()) {
            if (!isTerminalCeremony(ceremony)) return true
        }
        return false
    }

    shutdown(): void {
        for (const timer of this.expirationTimers.values()) {
            clearTimeout(timer)
        }
        this.expirationTimers.clear()
        for (const handle of this.processes.values()) {
            handle.cancel()
        }
    }

    async start(params: {
        userId: string
        provider: AiRuntimeProvider
        displayName: string
        onCredentials?: (credential: string) => Promise<void>
    }): Promise<SubscriptionAuthCeremony> {
        if (!aiRuntimeProviderSupportsSubscription(params.provider)) {
            throw new Error(
                `${params.provider} does not support subscription login`,
            )
        }
        const nativeHome = await mkdtemp(join(tmpdir(), 'memex-provider-auth-'))
        this.cancelActiveCeremonies(params.userId, params.provider)
        const id = randomUUID()
        const expiresAt = new Date(
            Date.now() + SUBSCRIPTION_AUTH_TTL_MS,
        ).toISOString()
        const ceremony: SubscriptionAuthCeremony = {
            id,
            userId: params.userId,
            provider: params.provider,
            status: 'pending',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            expiresAt,
        }
        this.ceremonies.set(id, ceremony)
        this.scheduleExpiration(ceremony)
        void this.run({
            ceremony,
            nativeHome,
            displayName: params.displayName,
            onCredentials: params.onCredentials,
        })
        return ceremony
    }

    get(userId: string, ceremonyId: string): SubscriptionAuthCeremony {
        const ceremony = this.ceremonies.get(ceremonyId)
        if (!ceremony || ceremony.userId !== userId) {
            throw new Error('Subscription login ceremony not found')
        }
        return ceremony
    }

    subscribe(
        userId: string,
        ceremonyId: string,
        listener: CeremonyListener,
    ): () => void {
        this.get(userId, ceremonyId)
        const listeners =
            this.listeners.get(ceremonyId) ?? new Set<CeremonyListener>()
        listeners.add(listener)
        this.listeners.set(ceremonyId, listeners)
        return () => {
            listeners.delete(listener)
            if (!listeners.size) this.listeners.delete(ceremonyId)
        }
    }

    cancel(userId: string, ceremonyId: string): boolean {
        const ceremony = this.get(userId, ceremonyId)
        if (isTerminalCeremony(ceremony)) return true
        if (this.savingCredentials.has(ceremonyId)) return false
        this.processes.get(ceremonyId)?.cancel()
        this.update(ceremonyId, { ...ceremony, status: 'cancelled' })
        return true
    }

    submitCode(userId: string, ceremonyId: string, code: string): void {
        const ceremony = this.get(userId, ceremonyId)
        const trimmedCode = code.trim()
        if (
            ceremony.provider !== 'claude' ||
            ceremony.status !== 'waiting_for_user' ||
            !trimmedCode ||
            trimmedCode.length > 4096
        ) {
            throw new Error('Claude authorization code is invalid')
        }
        const process = this.processes.get(ceremonyId)
        if (!process) throw new Error('Claude login is no longer running')
        process.writeInput(trimmedCode)
    }

    private cancelActiveCeremonies(
        userId: string,
        provider: AiRuntimeProvider,
    ): void {
        for (const ceremony of this.ceremonies.values()) {
            if (
                ceremony.userId === userId &&
                ceremony.provider === provider &&
                !isTerminalCeremony(ceremony)
            ) {
                this.cancel(userId, ceremony.id)
            }
        }
    }

    private scheduleExpiration(ceremony: SubscriptionAuthCeremony): void {
        const timer = setTimeout(() => {
            const current = this.ceremonies.get(ceremony.id)
            if (!current || isTerminalCeremony(current)) return
            this.processes.get(ceremony.id)?.cancel()
            this.update(ceremony.id, {
                ...current,
                status: 'expired',
                error: 'Subscription login expired',
            })
        }, SUBSCRIPTION_AUTH_TTL_MS)
        timer.unref()
        this.expirationTimers.set(ceremony.id, timer)
    }

    private clearExpiration(ceremonyId: string): void {
        const timer = this.expirationTimers.get(ceremonyId)
        if (timer) clearTimeout(timer)
        this.expirationTimers.delete(ceremonyId)
    }

    private beginCredentialSave(
        id: string,
    ): SubscriptionAuthCeremony | undefined {
        const ceremony = this.ceremonies.get(id)
        if (!ceremony || isTerminalCeremony(ceremony)) return
        this.savingCredentials.add(id)
        this.clearExpiration(id)
        return ceremony
    }

    private async run({
        ceremony,
        nativeHome,
        displayName,
        onCredentials,
    }: {
        ceremony: SubscriptionAuthCeremony
        nativeHome: string
        displayName: string
        onCredentials?: (credential: string) => Promise<void>
    }): Promise<void> {
        try {
            if (ceremony.provider === 'muse') {
                const host = await MuseHost.open({
                    processes: this.processExecutor,
                    command: this.commands.muse,
                    nativeHome,
                    onProcess: (handle) => {
                        const current = this.ceremonies.get(ceremony.id)
                        if (!current || isTerminalCeremony(current))
                            handle.cancel()
                        else this.processes.set(ceremony.id, handle)
                    },
                })
                try {
                    await host.loginDevice((details) => {
                        const current = this.ceremonies.get(ceremony.id)
                        if (!current || isTerminalCeremony(current)) return
                        this.update(ceremony.id, {
                            ...current,
                            ...details,
                            status: 'waiting_for_user',
                            instructions:
                                'Sign in with the Meta account that holds your Muse Code subscription.',
                        })
                    })
                } finally {
                    await host.close()
                }
                const credential = await serializeNativeHome(nativeHome)
                await captureMuseCredential(credential, nativeHome)
                const current = this.beginCredentialSave(ceremony.id)
                if (!current) return
                const connection = await this.storage.createConnection({
                    userId: ceremony.userId,
                    provider: 'muse',
                    authMode: 'subscription',
                    displayName,
                    credential,
                    capabilities: this.capabilities.muse,
                })
                this.update(ceremony.id, {
                    ...current,
                    status: 'completed',
                    connection,
                })
                return
            }
            const handle = await this.processExecutor.start({
                command: this.commands[ceremony.provider],
                args: this.authArgs(ceremony.provider),
                cwd: nativeHome,
                env: this.authEnv(ceremony.provider, nativeHome),
            })
            const currentBeforeWait = this.ceremonies.get(ceremony.id)
            if (!currentBeforeWait || isTerminalCeremony(currentBeforeWait)) {
                handle.cancel()
                await handle.wait()
                return
            }
            this.processes.set(ceremony.id, handle)
            this.update(ceremony.id, {
                ...currentBeforeWait,
                status: 'waiting_for_user',
            })

            const consumeOutput = (async () => {
                for await (const output of handle.output) {
                    const current = this.ceremonies.get(ceremony.id)
                    if (!current || isTerminalCeremony(current)) continue
                    const line = stripAnsiEscapeSequences(output.line)
                    const uri = line.match(/https?:\/\/\S+/)?.[0]
                    const code =
                        ceremony.provider === 'claude'
                            ? undefined
                            : extractDeviceUserCode(line)
                    if (uri || code) {
                        this.update(ceremony.id, {
                            ...current,
                            verificationUrl: uri ?? current.verificationUrl,
                            userCode: code ?? current.userCode,
                        })
                    }
                }
            })()
            const result = await handle.wait()
            await consumeOutput
            const current = this.ceremonies.get(ceremony.id)
            if (!current || isTerminalCeremony(current)) return
            if (result.code !== 0) {
                this.update(ceremony.id, {
                    ...current,
                    status: 'failed',
                    error: `Provider login exited with code ${String(result.code)}`,
                })
                return
            }
            const credential = await serializeNativeHome(nativeHome)
            const saving = this.beginCredentialSave(ceremony.id)
            if (!saving) return
            const connection = onCredentials
                ? await onCredentials(credential).then(() => undefined)
                : ceremony.provider === 'codex'
                  ? await this.storage.connectCodexSubscription({
                        userId: ceremony.userId,
                        displayName,
                        credential,
                        capabilities: this.capabilities.codex,
                    })
                  : await this.storage.createConnection({
                        userId: ceremony.userId,
                        provider: ceremony.provider,
                        authMode: 'subscription',
                        displayName,
                        credential,
                        capabilities: this.capabilities[ceremony.provider],
                    })
            this.update(ceremony.id, {
                ...saving,
                status: 'completed',
                connection,
            })
        } catch (error) {
            const current = this.ceremonies.get(ceremony.id)
            if (!current || isTerminalCeremony(current)) return
            this.update(ceremony.id, {
                ...current,
                status: 'failed',
                error: error instanceof Error ? error.message : String(error),
            })
        } finally {
            this.savingCredentials.delete(ceremony.id)
            this.processes.delete(ceremony.id)
            await rm(nativeHome, { recursive: true, force: true })
        }
    }

    private authArgs(provider: AiRuntimeProvider): string[] {
        switch (provider) {
            case 'codex':
                return [
                    'login',
                    '--device-auth',
                    '-c',
                    'cli_auth_credentials_store="file"',
                ]
            case 'claude':
                return ['auth', 'login']
            case 'grok':
                return ['login', '--device-auth']
            case 'kimi':
                return ['login']
            case 'qwen':
                throw new Error('Qwen does not support subscription login')
            case 'openrouter':
                throw new Error(
                    'OpenRouter does not support subscription login',
                )
            case 'muse':
                throw new Error(
                    'Muse login requires the native session protocol',
                )
        }
    }

    private authEnv(
        provider: AiRuntimeProvider,
        nativeHome: string,
    ): Record<string, string> {
        switch (provider) {
            case 'codex':
                return { HOME: nativeHome, CODEX_HOME: nativeHome }
            case 'claude':
                return {
                    HOME: nativeHome,
                    CLAUDE_CONFIG_DIR: nativeHome,
                    BROWSER: 'true',
                }
            case 'grok':
                return { HOME: nativeHome, GROK_HOME: nativeHome }
            case 'kimi':
                return {
                    HOME: nativeHome,
                    KIMI_CODE_HOME: nativeHome,
                    KIMI_DISABLE_TELEMETRY: '1',
                    KIMI_CODE_NO_AUTO_UPDATE: '1',
                }
            case 'qwen':
                throw new Error('Qwen does not support subscription login')
            case 'openrouter':
                throw new Error(
                    'OpenRouter does not support subscription login',
                )
            case 'muse':
                throw new Error(
                    'Muse login requires the native session protocol',
                )
        }
    }

    private update(id: string, ceremony: SubscriptionAuthCeremony): void {
        const updated = { ...ceremony, updatedAt: new Date().toISOString() }
        if (isTerminalCeremony(updated)) {
            delete updated.verificationUrl
            delete updated.userCode
            delete updated.instructions
            this.clearExpiration(id)
            const timer = setTimeout(() => {
                this.ceremonies.delete(id)
                this.listeners.delete(id)
                this.expirationTimers.delete(id)
            }, SUBSCRIPTION_AUTH_TTL_MS)
            timer.unref()
            this.expirationTimers.set(id, timer)
        }
        this.ceremonies.set(id, updated)
        for (const listener of this.listeners.get(id) ?? []) listener(updated)
    }
}
